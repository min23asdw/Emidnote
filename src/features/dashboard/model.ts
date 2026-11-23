import Decimal from 'decimal.js';
import type { ISODate, SourceDocument, Transaction } from '@/domain/types';
import { runLedger, type Split } from '@/domain/lots';
import {
  concentration,
  dcaConsistency,
  dipBuyIndex,
  feeStats,
  investedSeries,
  streaks,
  tradeSizeHistogram,
  buysByWeekday,
  type Concentration,
  type DcaScore,
  type DipBuyPoint,
  type DipBuyTicker,
} from '@/domain/metrics';
import { sectorOf, type Sector } from '@/config/sectors';
import { buildInsights, type Insight } from './insights';
import { buildPnl, type PnlModel, type StatementDoc } from './pnlModel';
import type { Dividend } from '@/domain/tax/types';
import {
  buildBalance,
  buildBridge,
  buildDividends,
  buildIdentity,
  buildTurnover,
  liveBalance,
  type BalanceModel,
  type BridgeModel,
  type DividendModel,
  type IdentityModel,
  type TurnoverModel,
} from './wealthModel';
import { buildExtras, type DashExtraInput, type ExtrasModel } from './extrasModel';
import { buildDisposition } from './profileModel';
import { flowOf } from './cashModel';
import { movementAmount } from './yearlyModel';

/**
 * Everything the Dashboard draws (spec §6.2), built in one pure pass from the ledger. Chart values are plain numbers
 * (they are only drawn); the sums behind them are Decimal in the domain functions.
 */

export type DashCurrency = 'THB' | 'USD';
export interface DashFilters {
  from?: ISODate;
  to?: ISODate;
  /** Empty = all tickers. */
  symbols: string[];
  market: Transaction['market'];
  currency: DashCurrency;
}

export interface MonthlyBars {
  months: string[];
  series: { name: string; data: number[] }[];
  cumulative: number[];
}

/** ExtrasModel: yearly statements, cash flow, remittances and the investor profile (extrasModel.ts). */
export interface DashboardModel extends ExtrasModel {
  /** No counted trade in this market at all (the page shows its empty state). */
  empty: boolean;
  /** Trades inside the filters. */
  tradeCount: number;
  currency: DashCurrency;
  range: { first: ISODate; last: ISODate } | null;
  allSymbols: string[];
  kpis: {
    invested: number;
    investedOther: number | null;
    buys: number;
    tickers: number;
    feeTHB: number;
    feePct: number | null;
    avgFx: number | null;
    streak: number;
    streakMax: number;
  };
  /** Per-day money bought (`days`) and sold (`sellDays`); `years` covers both. */
  heatmap: { years: number[]; days: [ISODate, number][]; sellDays: [ISODate, number][] };
  monthly: MonthlyBars;
  /** Sales per month (net received), by ticker, same months as `monthly`. */
  monthlySells: MonthlyBars;
  timeline: { symbol: string; invested: number; buys: [ISODate, number, number][]; avg: [ISODate, number][] }[];
  concentration: Concentration | null;
  dbi: { overall: number | null; tickers: DipBuyTicker[]; points: DipBuyPoint[] };
  dca: { scores: DcaScore[]; gapMonths: string[] };
  fees: { months: string[]; fee: number[]; gross: number[]; pct: (number | null)[] };
  /** Effective FX paid per trade day (THB ÷ USD over that day's buys), with the number of buys; BOT notes. */
  fx: { days: [ISODate, number, number][]; bot: [ISODate, number][] };
  capital: { dates: ISODate[]; thb: number[]; ccy: number[] };
  exchanges: { name: string; value: number }[];
  sectors: { name: Sector | 'Unknown'; value: number }[];
  sizes: { from: number; to: number | null; count: number }[];
  weekdays: number[];
  sankey: { nodes: { name: string }[]; links: { source: string; target: string; value: number }[] };
  /** Realized/unrealized P&L and trading behaviour, valued without network prices. */
  pnl: PnlModel;
  /** #1 From money put in to what is held now (plus dividends). Null with nothing bought, sold or held. */
  bridge: BridgeModel | null;
  /** #2 Dividends received (offshore only). */
  dividends: DividendModel;
  /** #3 Month-end balance sheet from the Dime statements (offshore only, the whole account). */
  balance: BalanceModel;
  /** #8 Win rate, payoff, holding days of winners vs losers. */
  identity: IdentityModel;
  /** #8 Sales ÷ average capital in stocks, per year. */
  turnover: TurnoverModel;
  insights: Insight[];
  /** Ticker → colour, the same in every chart (filled by the dashboard worker from the stored colours). */
  colors: Record<string, string>;
}

const TOP_MONTHLY = 8;
export const OTHER = '__other__';

/** The BOT rate on the latest FX note on or before `asOf` (null when none). */
function lastFxNote(
  docs: readonly Pick<SourceDocument, 'fxNote' | 'effectiveDate' | 'voidedBy'>[],
  asOf: ISODate,
): number | null {
  let best: { date: ISODate; rate: number } | null = null;
  for (const d of docs) {
    if (d.voidedBy || !d.fxNote?.rate || !d.effectiveDate || d.effectiveDate > asOf) continue;
    if (!best || d.effectiveDate > best.date) best = { date: d.effectiveDate, rate: Number(d.fxNote.rate) };
  }
  return best && best.rate > 0 ? best.rate : null;
}
export const SANKEY_IN = '__invested__';
export const SANKEY_SOLD = '__sold__';
export const SANKEY_HELD = '__held__';

const num = (v: string | null | undefined): number => (v ? Number(v) : 0);
const month = (d: ISODate) => d.slice(0, 7);

function monthsBetween(first: string, last: string): string[] {
  const out: string[] = [];
  let [y, m] = first.split('-').map(Number) as [number, number];
  const [ly, lm] = last.split('-').map(Number) as [number, number];
  while (y < ly || (y === ly && m <= lm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++;
    if (m === 13) {
      y++;
      m = 1;
    }
  }
  return out;
}

/** Monthly amount per ticker (bought or sold): the top 8 by total, the rest folded into "other" (spec §6.2 #3). */
function monthlyByTicker(buys: Transaction[], amount: (t: Transaction) => number, months: string[]): MonthlyBars {
  const totals = new Map<string, number>();
  for (const t of buys) totals.set(t.symbol, (totals.get(t.symbol) ?? 0) + amount(t));
  const top = [...totals]
    .sort((a, b) => b[1] - a[1])
    .slice(0, TOP_MONTHLY)
    .map(([s]) => s);
  const index = new Map(months.map((m, i) => [m, i]));
  const series = new Map<string, number[]>([...top, OTHER].map((s) => [s, months.map(() => 0)]));
  for (const t of buys) {
    const key = top.includes(t.symbol) ? t.symbol : OTHER;
    series.get(key)![index.get(month(t.tradeDate))!]! += amount(t);
  }
  let run = 0;
  const perMonth = months.map((_, i) => [...series.values()].reduce((s, d) => s + d[i]!, 0));
  return {
    months,
    series: [...series].filter(([, d]) => d.some((v) => v > 0)).map(([name, data]) => ({ name, data })),
    cumulative: perMonth.map((v) => (run += v)),
  };
}

/** Money per trade date, oldest first (the calendar heatmap's cells). */
function perDay(trades: Transaction[], amount: (t: Transaction) => number): [ISODate, number][] {
  const days = new Map<ISODate, number>();
  for (const t of trades) days.set(t.tradeDate, (days.get(t.tradeDate) ?? 0) + amount(t));
  return [...days].sort((a, b) => a[0].localeCompare(b[0]));
}

/** Effective FX per trade day: Σ gross.thb / Σ gross.ccy of that day's offshore buys (≤ one point per day). */
function fxPerDay(buys: Transaction[]): [ISODate, number, number][] {
  const days = new Map<ISODate, { thb: number; ccy: number; n: number }>();
  for (const t of buys) {
    if (t.market !== 'OFFSHORE' || t.gross.thb === null || num(t.gross.ccy) === 0) continue;
    const d = days.get(t.tradeDate) ?? { thb: 0, ccy: 0, n: 0 };
    days.set(t.tradeDate, { thb: d.thb + num(t.gross.thb), ccy: d.ccy + num(t.gross.ccy), n: d.n + 1 });
  }
  return [...days]
    .map(([date, d]) => [date, d.thb / d.ccy, d.n] as [ISODate, number, number])
    .sort((a, b) => a[0].localeCompare(b[0]));
}

/** Each ticker's buys (date, own price, amount) and its moving average cost (spec §6.2 #4). */
function timelines(trades: Transaction[], amount: (t: Transaction) => number) {
  const bySymbol = new Map<string, Transaction[]>();
  for (const t of trades) {
    const list = bySymbol.get(t.symbol);
    if (list) list.push(t);
    else bySymbol.set(t.symbol, [t]);
  }
  return [...bySymbol]
    .map(([symbol, xs]) => {
      let units = new Decimal(0);
      let cost = new Decimal(0);
      const buys: [ISODate, number, number][] = [];
      const avg: [ISODate, number][] = [];
      let invested = 0;
      for (const t of xs.sort((a, b) => a.tradeDate.localeCompare(b.tradeDate) || a.id.localeCompare(b.id))) {
        if (t.type === 'BUY' || t.type === 'REW') {
          units = units.plus(t.units);
          cost = cost.plus(t.gross.ccy).plus(t.feeInclVat.ccy);
          if (t.type === 'BUY') {
            buys.push([t.tradeDate, Number(t.effectivePrice), amount(t)]);
            invested += amount(t);
          }
        } else if (t.type === 'SEL' && units.gt(0)) {
          const sold = Decimal.min(units, t.units);
          cost = cost.minus(cost.mul(sold).div(units));
          units = units.minus(sold);
        }
        if (units.gt(0)) avg.push([t.tradeDate, cost.div(units).toNumber()]);
      }
      return { symbol, invested, buys, avg };
    })
    .filter((x) => x.buys.length > 0)
    .sort((a, b) => b.invested - a.invested || a.symbol.localeCompare(b.symbol));
}

export function buildDashboard(
  all: readonly Transaction[],
  docs: readonly (Pick<SourceDocument, 'fxNote' | 'effectiveDate' | 'voidedBy'> & Partial<StatementDoc>)[],
  f: DashFilters,
  today: ISODate,
  /**
   * Results that don't depend on the display currency (cost lots, metrics), kept by the caller between calls with
   * the same data. Switching THB/USD then only re-sums amounts. The caller clears it when the data changes.
   */
  memo?: Map<string, unknown>,
  /** The user's sector per ticker (Settings); the bundled table fills the rest. */
  sectorFor: Readonly<Record<string, Sector | 'Unknown'>> = {},
  /**
   * M9: the ledger's input after the splits and ticker changes read from the monthly statements. Only holdings and
   * cost use it; trade charts keep the symbols printed on the notes.
   */
  ledgerInput: (txs: readonly Transaction[]) => { transactions: readonly Transaction[]; splits?: readonly Split[] } = (
    txs,
  ) => ({ transactions: txs }),
  /** The Tax page's dividend records (entered by hand or imported); statement estimates are added here. */
  dividendRecords: readonly Dividend[] = [],
  /** The Tax page's cash movements and a digest of its model (absent in sample mode). */
  extra: DashExtraInput = {},
): DashboardModel {
  const scope = JSON.stringify([f.from, f.to, f.symbols, f.market, today]);
  const once = <T>(name: string, compute: () => T): T => {
    if (!memo) return compute();
    const key = `${name}|${scope}`;
    if (!memo.has(key)) memo.set(key, compute());
    return memo.get(key) as T;
  };
  const currency: DashCurrency = f.market === 'TH' ? 'THB' : f.currency;
  const amount = (t: Transaction) => (currency === 'THB' ? num(t.total.thb) : num(t.total.ccy));
  const inMarket = all.filter((t) => !t.excludedReason && t.market === f.market);
  const allSymbols = [...new Set(inMarket.map((t) => t.symbol))].sort();
  const bySymbol = f.symbols.length ? inMarket.filter((t) => f.symbols.includes(t.symbol)) : inMarket;
  const upTo = f.to ? bySymbol.filter((t) => t.tradeDate <= f.to!) : bySymbol;
  const trades = upTo.filter((t) => !f.from || t.tradeDate >= f.from);
  const buys = trades.filter((t) => t.type === 'BUY');
  const dates = trades.map((t) => t.tradeDate).sort();
  const range = dates.length ? { first: dates[0]!, last: dates.at(-1)! } : null;

  // Holdings as of the end of the range: the ledger runs over all history up to `to`.
  const ledger = once('ledger', () => runLedger({ ...ledgerInput(upTo), method: 'FIFO' }));
  const conc = once('concentration', () => concentration(ledger.positions));

  const fees = once('fees', () => feeStats(trades));
  const fxTotals = buys.reduce(
    (a, t) => (t.gross.thb === null ? a : { thb: a.thb + num(t.gross.thb), ccy: a.ccy + num(t.gross.ccy) }),
    { thb: 0, ccy: 0 },
  );
  const series = once('series', () => investedSeries(upTo));
  const shown = series.filter((p) => !f.from || p.date >= f.from);
  const last = series.at(-1);
  const streak = once('streaks', () => streaks(trades, today));
  const months = range ? monthsBetween(month(range.first), month(range.last)) : [];
  const boughtMonths = new Set(buys.map((t) => month(t.tradeDate)));
  const buyMonths = buys.length ? monthsBetween(month(buys[0]!.tradeDate), month(buys.at(-1)!.tradeDate)) : [];

  const sells = trades.filter((t) => t.type === 'SEL');
  const days = perDay(buys, amount);
  const sellDays = perDay(sells, amount);

  const exchanges = new Map<string, number>();
  const sectors = new Map<Sector | 'Unknown', number>();
  for (const t of buys) {
    const mic = t.exchangeMic ?? (t.instrument === 'OPTION' ? 'OPTION' : t.market);
    exchanges.set(mic, (exchanges.get(mic) ?? 0) + amount(t));
    const sector = sectorFor[t.symbol] ?? sectorOf(t.symbol, t.option?.underlying) ?? 'Unknown';
    sectors.set(sector, (sectors.get(sector) ?? 0) + amount(t));
  }

  // Money flow (spec §6.2 #13), cost basis in THB: invested → each ticker → sold / still held.
  const links: DashboardModel['sankey']['links'] = [];
  const costIn = new Map<string, Decimal>();
  const soldCost = new Map<string, Decimal>();
  for (const l of ledger.lots) costIn.set(l.symbol, (costIn.get(l.symbol) ?? new Decimal(0)).plus(l.costTHB));
  for (const m of ledger.matches) soldCost.set(m.symbol, (soldCost.get(m.symbol) ?? new Decimal(0)).plus(m.costTHB));
  for (const [symbol, cost] of costIn) {
    if (cost.lte(0)) continue;
    const sold = soldCost.get(symbol) ?? new Decimal(0);
    links.push({ source: SANKEY_IN, target: symbol, value: cost.toNumber() });
    if (sold.gt(0)) links.push({ source: symbol, target: SANKEY_SOLD, value: sold.toNumber() });
    const held = cost.minus(sold);
    if (held.gt(0)) links.push({ source: symbol, target: SANKEY_HELD, value: held.toNumber() });
  }
  const nodeNames = [...new Set(links.flatMap((l) => [l.source, l.target]))];

  const fxBot = docs
    .filter((d) => !d.voidedBy && d.fxNote?.rate && d.effectiveDate)
    .filter((d) => (!f.from || d.effectiveDate! >= f.from) && (!f.to || d.effectiveDate! <= f.to))
    .map((d) => [d.effectiveDate!, Number(d.fxNote!.rate)] as [ISODate, number])
    .sort((a, b) => a[0].localeCompare(b[0]));

  const asOf = f.to ?? today;
  const pnl = buildPnl({
    ledger,
    trades,
    docs,
    currency,
    months,
    ...(f.from ? { from: f.from } : {}),
    asOf,
    sectorFor,
    ...(extra.market ? { market: extra.market } : {}),
  });
  const avgFx = fxTotals.ccy === 0 ? null : fxTotals.thb / fxTotals.ccy;
  const dividends = buildDividends({
    manual: f.market === 'OFFSHORE' ? dividendRecords : [],
    docs: f.market === 'OFFSHORE' ? docs : [],
    currency,
    // No buys in the period: the latest FX note up to the period's end, so THB dividends are not lost.
    fallbackFx: avgFx ?? lastFxNote(docs, asOf),
    ...(f.from ? { from: f.from } : {}),
    to: asOf,
    symbols: f.symbols,
    costHeld: new Map(pnl.held.map((h) => [h.symbol, h.cost])),
  });

  const dbi = once('dbi', () => dipBuyIndex(trades, undefined, ledgerInput(upTo).splits ?? []));
  const dca = once('dca', () => dcaConsistency(trades));
  const identity = buildIdentity(pnl.sells);
  // Holdings and cash are whole-account totals: with a ticker filter the capital line (filtered) is not comparable.
  const sheet = buildBalance(
    f.market === 'OFFSHORE' ? docs : [],
    f.symbols.length ? [] : series,
    currency,
    f.from,
    asOf,
  );
  // Holdings are only the whole account without a ticker filter, so only then does a live end point add up.
  const balance: BalanceModel = f.symbols.length
    ? sheet
    : {
        ...sheet,
        live: liveBalance({
          balance: sheet,
          held: pnl.held,
          marketAsOf: pnl.prices.marketAsOf,
          flows: cashFlows(trades, amount, extra.movements ?? [], currency, avgFx),
          series,
          currency,
        }),
      };
  const turnover = buildTurnover(trades, amount, series, currency, asOf);
  const disposition = once('disposition', () => {
    const input = ledgerInput(upTo);
    return buildDisposition({
      trades: input.transactions,
      splits: input.splits ?? [],
      matches: ledger.matches,
      ...(f.from ? { from: f.from } : {}),
    });
  });

  const model: Omit<DashboardModel, 'insights' | 'colors'> = {
    empty: inMarket.length === 0,
    tradeCount: trades.length,
    currency,
    range,
    allSymbols,
    kpis: {
      invested: currency === 'THB' ? num(last?.investedTHB) : num(last?.investedCcy),
      investedOther: f.market === 'TH' ? null : currency === 'THB' ? num(last?.investedCcy) : num(last?.investedTHB),
      buys: buys.length,
      tickers: new Set(buys.map((t) => t.symbol)).size,
      feeTHB: num(fees.total.feeTHB),
      feePct: fees.total.pct,
      avgFx: f.market === 'TH' || fxTotals.ccy === 0 ? null : fxTotals.thb / fxTotals.ccy,
      streak: streak.monthly.current,
      streakMax: streak.monthly.max,
    },
    heatmap: {
      years: [...new Set([...buys, ...sells].map((t) => Number(t.tradeDate.slice(0, 4))))].sort(),
      days,
      sellDays,
    },
    monthly: monthlyByTicker(buys, amount, months),
    monthlySells: monthlyByTicker(sells, amount, months),
    timeline: timelines(trades, amount),
    concentration: conc,
    dbi,
    dca: { scores: dca, gapMonths: buyMonths.filter((m) => !boughtMonths.has(m)) },
    fees: {
      months: fees.byMonth.map((x) => x.key),
      fee: fees.byMonth.map((x) => Number(x.feeTHB)),
      gross: fees.byMonth.map((x) => Number(x.grossTHB)),
      pct: fees.byMonth.map((x) => x.pct),
    },
    fx: {
      days: once('fxDays', () => fxPerDay(buys)),
      bot: fxBot,
    },
    capital: {
      dates: shown.map((p) => p.date),
      thb: shown.map((p) => Number(p.investedTHB)),
      ccy: shown.map((p) => Number(p.investedCcy)),
    },
    exchanges: [...exchanges].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value),
    sectors: [...sectors].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value),
    sizes: once('sizes', () => tradeSizeHistogram(trades)),
    weekdays: once('weekdays', () => buysByWeekday(trades)),
    sankey: { nodes: nodeNames.map((name) => ({ name })), links },
    pnl,
    bridge: buildBridge({ trades, amount, currency, pnl, dividends }),
    dividends,
    balance,
    identity,
    turnover,
    ...buildExtras({
      trades,
      amount,
      currency,
      market: f.market,
      symbols: f.symbols,
      ...(f.from ? { from: f.from } : {}),
      asOf,
      today,
      bot: fxBot,
      fallbackFx: avgFx,
      pnl,
      dividends,
      balance,
      turnover,
      identity,
      dca,
      dbi: dbi.overall,
      concentration: conc,
      disposition,
      extra,
    }),
  };
  return { ...model, insights: buildInsights(model, trades, today), colors: {} };
}

/** Sales and deposits in, buys and transfers out: what moves the account's cash between statements. */
function cashFlows(
  trades: readonly Transaction[],
  amount: (t: Transaction) => number,
  movements: NonNullable<DashExtraInput['movements']>,
  currency: 'THB' | 'USD',
  fallbackFx: number | null,
): { date: ISODate; value: number }[] {
  const out: { date: ISODate; value: number }[] = [];
  for (const t of trades) {
    if (t.type === 'BUY') out.push({ date: t.tradeDate, value: -Math.abs(amount(t)) });
    if (t.type === 'SEL') out.push({ date: t.tradeDate, value: Math.abs(amount(t)) });
  }
  for (const m of movements) {
    const key = flowOf(m);
    if (!key) continue;
    const v = Math.abs(movementAmount(m, currency, fallbackFx));
    out.push({ date: m.date, value: key === 'deposits' ? v : -v });
  }
  return out;
}
