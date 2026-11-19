import type { ISODate, Transaction } from '@/domain/types';
import type { Dividend } from '@/domain/tax/types';
import type { InvestedPoint } from '@/domain/metrics';
import { dividendsFromStatements, type StatementPoint } from '@/domain/tax/statementDividends';
import type { PnlModel, StatementDoc } from './pnlModel';

/**
 * The Dashboard read as personal financial statements (offline, no network prices): a bridge from money put in to
 * what is held now, dividends, a month-end balance sheet from the Dime statements, and the trader's habits (win
 * rate, payoff, how long winners vs losers are kept, turnover). Plain numbers: these are only drawn.
 */

export type Ccy = 'THB' | 'USD';

export type BridgeKey =
  'opening' | 'bought' | 'sold' | 'realized' | 'unrealized' | 'held' | 'divGross' | 'wht' | 'total';

export interface BridgeStep {
  key: BridgeKey;
  value: number;
  /** A running subtotal (drawn from zero) rather than a change. */
  total: boolean;
}

export interface BridgeModel {
  steps: BridgeStep[];
  /** Fees paid in the period; already inside the cost and proceeds above. */
  fees: number;
}

export interface DividendModel {
  months: string[];
  gross: number[];
  wht: number[];
  net: number[];
  cumulative: number[];
  total: { gross: number; wht: number; net: number };
  /** Some amounts are estimated from the statements' running total (15% withholding assumed). */
  estimated: boolean;
  /** Gross over the 12 months to the period's end ÷ cost of what is held now. */
  ttmYield: number | null;
  /** Dividends with a known ticker (entered or imported), trailing 12 months. */
  bySymbol: { symbol: string; gross: number; yieldOnCost: number | null }[];
}

export interface BalanceModel {
  dates: ISODate[];
  holdings: number[];
  cash: number[];
  /** Net money put into stocks (buys − sale proceeds) as of each statement; null before the first trade. */
  capital: (number | null)[];
  /** A point after the last statement, priced at the closes fetched on the Experimental page; null without them. */
  live: LiveBalance | null;
}

export interface LiveBalance {
  /** The market close the holdings are priced at. */
  date: ISODate;
  holdings: number;
  /** The last statement's cash moved by the trades and transfers since (dividends since are not counted). */
  cash: number;
  capital: number | null;
}

/** [min, Q1, median, Q3, max] of holding days. */
export type Box = [number, number, number, number, number];

export interface IdentityModel {
  sells: number;
  wins: number;
  winRate: number | null;
  avgWin: number | null;
  avgLoss: number | null;
  /** Average win ÷ average loss. */
  payoff: number | null;
  /** Total won ÷ total lost. */
  profitFactor: number | null;
  hold: { winners: Box | null; losers: Box | null; winnerCount: number; loserCount: number };
}

export interface TurnoverModel {
  years: number[];
  sold: number[];
  /** Average month-end net capital in stocks that year. */
  capital: number[];
  /** sold ÷ capital; null when nothing was in stocks. */
  ratio: (number | null)[];
}

const num = (v: string | null | undefined): number => (v ? Number(v) : 0);
const month = (d: ISODate) => d.slice(0, 7);

function monthsBetween(first: string, last: string): string[] {
  const out: string[] = [];
  let [y, m] = first.split('-').map(Number) as [number, number];
  const [ly, lm] = last.split('-').map(Number) as [number, number];
  while (y < ly || (y === ly && m <= lm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    if (++m === 13) {
      y++;
      m = 1;
    }
  }
  return out;
}

const sum = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0);

// ---------- #1 bridge ----------

/** An opening/other step under this share of the larger of bought and held is rounding noise; it is not drawn. */
const OPENING_MIN = 0.001;

export interface BridgeInput {
  trades: readonly Transaction[];
  amount: (t: Transaction) => number;
  currency: Ccy;
  pnl: Pick<PnlModel, 'sells' | 'held'>;
  dividends: Pick<DividendModel, 'total'>;
}

/**
 * Opening/other → + bought → − sold → + realized → + unrealized = value held → + dividends − withholding = total.
 * Value held = cost still held + unrealized, and cost still held = bought − proceeds + realized when every lot was
 * bought in the period; "opening" is the rest (lots from before the period, reward shares), so the bars always add up.
 */
export function buildBridge(p: BridgeInput): BridgeModel | null {
  const bought = sum(p.trades.filter((t) => t.type === 'BUY').map(p.amount));
  const sold = sum(p.trades.filter((t) => t.type === 'SEL').map((t) => Math.abs(p.amount(t))));
  const realized = sum(p.pnl.sells.map((s) => s.gain));
  const unrealized = sum(p.pnl.held.map((h) => h.value - h.cost));
  const held = sum(p.pnl.held.map((h) => h.value));
  if (bought === 0 && sold === 0 && held === 0) return null;
  const opening = held - (bought - sold + realized + unrealized);
  const fees = sum(
    p.trades
      .filter((t) => t.type === 'BUY' || t.type === 'SEL')
      .map((t) => num(p.currency === 'THB' ? t.feeInclVat.thb : t.feeInclVat.ccy)),
  );
  const { gross, wht } = p.dividends.total;
  const steps: BridgeStep[] = [
    ...(Math.abs(opening) >= OPENING_MIN * Math.max(bought, held)
      ? [{ key: 'opening' as const, value: opening, total: false }]
      : []),
    { key: 'bought', value: bought, total: false },
    { key: 'sold', value: -sold, total: false },
    { key: 'realized', value: realized, total: false },
    { key: 'unrealized', value: unrealized, total: false },
    { key: 'held', value: held, total: true },
    ...(gross !== 0
      ? [
          { key: 'divGross' as const, value: gross, total: false },
          { key: 'wht' as const, value: -wht, total: false },
          { key: 'total' as const, value: held + gross - wht, total: true },
        ]
      : []),
  ];
  return { steps, fees };
}

// ---------- #2 dividends ----------

export interface DividendInput {
  /** Hand-entered and imported dividends (the Tax page's records). */
  manual: readonly Dividend[];
  docs: readonly Partial<StatementDoc>[];
  currency: Ccy;
  /** USD→THB when a dividend has no rate of its own. */
  fallbackFx: number | null;
  from?: ISODate;
  to: ISODate;
  symbols: readonly string[];
  /** Cost of what is held now, per symbol, in the display currency. */
  costHeld: ReadonlyMap<string, number>;
}

/** The statements with a dividend running total (dividendsFromStatements drops re-sent copies of a date). */
function statementPoints(docs: readonly Partial<StatementDoc>[]): StatementPoint[] {
  return docs
    .filter((d) => d.docType === 'OFFSHORE_MONTHLY_STATEMENT' && !d.ignoredAt && !d.voidedBy && d.statement)
    .map((d) => ({ ...d.statement!, documentId: '' }));
}

const EMPTY_DIVIDENDS: DividendModel = {
  months: [],
  gross: [],
  wht: [],
  net: [],
  cumulative: [],
  total: { gross: 0, wht: 0, net: 0 },
  estimated: false,
  ttmYield: null,
  bySymbol: [],
};

/** Monthly dividends (gross, withholding, net) and yields, in the display currency. */
export function buildDividends(p: DividendInput): DividendModel {
  const est = dividendsFromStatements(statementPoints(p.docs), p.manual).estimates;
  // Statement estimates have no ticker: with a ticker filter only dividends that name one can be shown.
  const rate = (d: Dividend): number | null =>
    p.currency === 'USD' ? 1 : d.fxAtPay ? Number(d.fxAtPay) : p.fallbackFx;
  // A THB row with no rate at all is left out rather than drawn as 0.
  const all = [...p.manual, ...(p.symbols.length ? [] : est)].filter(
    (d) => (!p.symbols.length || p.symbols.includes(d.symbol)) && (rate(d) ?? 0) > 0,
  );
  const conv = (d: Dividend, usd: string) => Number(usd) * rate(d)!;
  const inPeriod = all.filter((d) => d.payDate <= p.to && (!p.from || d.payDate >= p.from));
  if (!inPeriod.length) return EMPTY_DIVIDENDS;

  const sorted = [...inPeriod].sort((a, b) => a.payDate.localeCompare(b.payDate));
  const months = monthsBetween(month(sorted[0]!.payDate), month(sorted.at(-1)!.payDate));
  const index = new Map(months.map((m, i) => [m, i]));
  const gross = months.map(() => 0);
  const wht = months.map(() => 0);
  for (const d of sorted) {
    const i = index.get(month(d.payDate))!;
    gross[i]! += conv(d, d.grossUSD);
    wht[i]! += conv(d, d.whtUSD);
  }
  const net = gross.map((g, i) => g - wht[i]!);
  let run = 0;
  const cumulative = net.map((v) => (run += v));

  const yearAgo = `${Number(p.to.slice(0, 4)) - 1}${p.to.slice(4)}`;
  const ttm = all.filter((d) => d.payDate > yearAgo && d.payDate <= p.to);
  const costTotal = sum([...p.costHeld.values()]);
  const ttmGross = sum(ttm.map((d) => conv(d, d.grossUSD)));
  const bySym = new Map<string, number>();
  for (const d of ttm) if (d.symbol) bySym.set(d.symbol, (bySym.get(d.symbol) ?? 0) + conv(d, d.grossUSD));

  return {
    months,
    gross,
    wht,
    net,
    cumulative,
    total: { gross: sum(gross), wht: sum(wht), net: sum(net) },
    estimated: inPeriod.some((d) => d.estimated),
    ttmYield: costTotal > 0 && ttmGross > 0 ? ttmGross / costTotal : null,
    bySymbol: [...bySym]
      .map(([symbol, g]) => {
        const cost = p.costHeld.get(symbol) ?? 0;
        return { symbol, gross: g, yieldOnCost: cost > 0 ? g / cost : null };
      })
      .sort((a, b) => (b.yieldOnCost ?? -1) - (a.yieldOnCost ?? -1) || b.gross - a.gross),
  };
}

// ---------- #3 balance sheet ----------

/** Net capital as of `date`: the last point on or before it. */
function capitalAt(series: readonly InvestedPoint[], date: ISODate, currency: Ccy): number | null {
  let v: number | null = null;
  for (const p of series) {
    if (p.date > date) break;
    v = Number(currency === 'THB' ? p.investedTHB : p.investedCcy);
  }
  return v;
}

/** Month-end holdings at market and cash, from the Dime statements' page-1 totals (the whole account). */
export function buildBalance(
  docs: readonly Partial<StatementDoc>[],
  series: readonly InvestedPoint[],
  currency: Ccy,
  from: ISODate | undefined,
  to: ISODate,
): BalanceModel {
  const byDate = new Map<ISODate, NonNullable<StatementDoc['statement']>>();
  for (const d of docs) {
    const s = d.statement;
    if (d.docType !== 'OFFSHORE_MONTHLY_STATEMENT' || d.ignoredAt || d.voidedBy || !s?.totalUSD) continue;
    if (s.asOf > to || (from && s.asOf < from)) continue;
    if (currency === 'THB' && !s.fxBot) continue;
    if (!byDate.has(s.asOf)) byDate.set(s.asOf, s);
  }
  const rows = [...byDate.values()].sort((a, b) => a.asOf.localeCompare(b.asOf));
  const fx = (s: (typeof rows)[number]) => (currency === 'THB' ? Number(s.fxBot) : 1);
  return {
    dates: rows.map((s) => s.asOf),
    holdings: rows.map((s) => (Number(s.totalUSD) - num(s.cashUSD)) * fx(s)),
    cash: rows.map((s) => num(s.cashUSD) * fx(s)),
    capital: rows.map((s) => capitalAt(series, s.asOf, currency)),
    live: null,
  };
}

export interface LiveBalanceInput {
  balance: BalanceModel;
  /** Held positions now, valued with the newest price each has. */
  held: readonly Pick<PnlModel['held'][number], 'value'>[];
  /** The oldest market close used for those positions; null when none came from the Experimental page. */
  marketAsOf: ISODate | null;
  /** Money into (+) and out of (−) the account's cash, dated: sales, buys, deposits, withdrawals. */
  flows: readonly { date: ISODate; value: number }[];
  series: readonly InvestedPoint[];
  currency: Ccy;
}

/**
 * The balance sheet's end pushed past the last statement to the market close: holdings at that price, cash from the
 * last statement plus what moved since. Only when the market close is newer than the statement.
 */
export function liveBalance(p: LiveBalanceInput): LiveBalance | null {
  const last = p.balance.dates.at(-1);
  if (!last || !p.marketAsOf || p.marketAsOf <= last) return null;
  const date = p.marketAsOf;
  const moved = sum(p.flows.filter((f) => f.date > last && f.date <= date).map((f) => f.value));
  return {
    date,
    holdings: sum(p.held.map((h) => h.value)),
    // Money from a transfer not imported yet would show as negative cash: there is none less than nothing.
    cash: Math.max(0, (p.balance.cash.at(-1) ?? 0) + moved),
    capital: capitalAt(p.series, date, p.currency),
  };
}

// ---------- #8 identity and turnover ----------

/** Quantile by linear interpolation (Excel QUARTILE.INC / numpy default). */
function quantile(sorted: readonly number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

export function boxOf(values: readonly number[]): Box | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return [s[0]!, quantile(s, 0.25), quantile(s, 0.5), quantile(s, 0.75), s.at(-1)!];
}

const mean = (xs: readonly number[]) => (xs.length ? sum(xs) / xs.length : null);

/** Win rate, payoff and how long winners vs losers were held, over the period's sales (FIFO). */
export function buildIdentity(sells: PnlModel['sells']): IdentityModel {
  const winners = sells.filter((s) => s.gain > 0);
  const losers = sells.filter((s) => s.gain < 0);
  const avgWin = mean(winners.map((s) => s.gain));
  const avgLossRaw = mean(losers.map((s) => -s.gain));
  const won = sum(winners.map((s) => s.gain));
  const lost = sum(losers.map((s) => -s.gain));
  return {
    sells: sells.length,
    wins: winners.length,
    winRate: sells.length ? winners.length / sells.length : null,
    avgWin,
    avgLoss: avgLossRaw,
    payoff: avgWin !== null && avgLossRaw ? avgWin / avgLossRaw : null,
    profitFactor: lost > 0 ? won / lost : null,
    hold: {
      winners: boxOf(winners.map((s) => s.days)),
      losers: boxOf(losers.map((s) => s.days)),
      winnerCount: winners.length,
      loserCount: losers.length,
    },
  };
}

/** Sales per calendar year ÷ the average month-end net capital in stocks that year. */
export function buildTurnover(
  trades: readonly Transaction[],
  amount: (t: Transaction) => number,
  series: readonly InvestedPoint[],
  currency: Ccy,
  to: ISODate,
): TurnoverModel {
  const sales = trades.filter((t) => t.type === 'SEL');
  const years = [
    ...new Set(trades.filter((t) => t.type === 'BUY' || t.type === 'SEL').map((t) => Number(t.tradeDate.slice(0, 4)))),
  ].sort((a, b) => a - b);
  const sold = years.map((y) =>
    sum(sales.filter((t) => t.tradeDate.startsWith(String(y))).map((t) => Math.abs(amount(t)))),
  );
  const capital = years.map((y) => {
    const ends = Array.from({ length: 12 }, (_, m) => {
      const last = new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10);
      return last > to ? null : last;
    }).filter((d): d is string => d !== null);
    if (!ends.length) ends.push(to);
    // Month-ends before the first trade have no capital yet: they are left out, not averaged in as 0.
    const values = ends
      .map((d) => capitalAt(series, d, currency))
      .filter((v): v is number => v !== null)
      .map((v) => Math.max(0, v));
    return values.length ? sum(values) / values.length : 0;
  });
  return { years, sold, capital, ratio: capital.map((c, i) => (c > 0 ? sold[i]! / c : null)) };
}
