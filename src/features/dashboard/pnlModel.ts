import Decimal from 'decimal.js';
import type { ISODate, SourceDocument, Transaction } from '@/domain/types';
import type { LedgerResult, RealizedMatch } from '@/domain/lots';
import { unrealized, type PriceSource } from '@/domain/pnl';
import { sectorOf, type Sector } from '@/config/sectors';
import { assetTypeOf, type AssetType } from './assetType';
import type { CapitalRow } from '@/domain/perfAnalytics';

/**
 * Profit and trading-behaviour charts that need no network: realized P&L from the cost lots, unrealized P&L valued
 * with the prices spec §5.3 allows offline (the latest monthly statement on or before the period's end, else the last
 * own trade price). "Theme" is the ticker's sector (bundled table + the user's choices in Settings).
 */

export type StatementDoc = Pick<SourceDocument, 'docType' | 'statement' | 'ignoredAt' | 'voidedBy'>;

export interface TickerPnl {
  symbol: string;
  realized: number;
  unrealized: number;
  total: number;
  held: boolean;
}

export interface HeldReturn {
  symbol: string;
  value: number;
  cost: number;
  /** Price vs average cost in the trade currency (USD offshore), as a fraction. */
  returnPct: number | null;
  priceSource: PriceSource;
  priceAsOf: ISODate;
}

export interface ThemePnl {
  name: Sector | 'Unknown';
  bought: number;
  total: number;
  /** total ÷ bought; null when nothing was bought in the period. */
  returnPct: number | null;
  /** Value held now; 0 when nothing of it is held. */
  value: number;
}

export interface SellPoint {
  txId: string;
  symbol: string;
  date: ISODate;
  /** Cost-weighted days from purchase to sale over the lots this sale closed (FIFO). */
  days: number;
  cost: number;
  gain: number;
  returnPct: number | null;
}

export interface HoldBucket {
  key: 'week' | 'month' | 'quarter' | 'year' | 'longer';
  count: number;
  wins: number;
  gain: number;
}

export interface PnlModel {
  tickers: TickerPnl[];
  held: HeldReturn[];
  /** Held tickers whose shares were changed by a split or reverse split: their value is in today's shares. */
  splitHeld: string[];
  themes: ThemePnl[];
  /** Value held now per asset type, biggest first (the allocation chart). */
  assetTypes: { name: AssetType; value: number }[];
  monthlyRealized: { months: string[]; gain: number[]; count: number[] };
  sells: SellPoint[];
  holdBuckets: HoldBucket[];
  activity: { months: string[]; buys: number[]; sells: number[] };
  /** Per ticker: money put in vs. sales plus value held now, largest buys first (the money-in vs. money-back chart). */
  capital: CapitalRow[];
  /** Where the held positions' prices came from (shown next to every unrealized figure, spec §5.3). */
  prices: {
    statement: number;
    lastTrade: number;
    market: number;
    statementAsOf: ISODate | null;
    /** The oldest market close used (they are usually all the same week). */
    marketAsOf: ISODate | null;
    /** "Try with sample data": the market closes are the sample's own made-up prices, not an API's. */
    simulated?: true;
  };
}

export interface PnlInput {
  ledger: Pick<LedgerResult, 'matches' | 'positions'> & Partial<Pick<LedgerResult, 'splits'>>;
  /** Counted trades inside the filters. */
  trades: readonly Transaction[];
  docs: readonly Partial<StatementDoc>[];
  currency: 'THB' | 'USD';
  months: string[];
  from?: ISODate;
  /** The period's end: statements after it are not used. */
  asOf: ISODate;
  sectorFor: Readonly<Record<string, Sector | 'Unknown'>>;
  /** Weekly closes fetched on the Experimental page (offshore only); used where newer than the statement. */
  market?: MarketPrices;
}

/** A weekly series as the Experimental page stores it: [Monday, close of that week], oldest first. */
export interface MarketSeries {
  rows: readonly (readonly [ISODate, number])[];
  /** UTC day of the fetch: the current week's close is only as new as this. */
  fetchedOn: ISODate;
}

export interface MarketPrices {
  stocks: Readonly<Record<string, MarketSeries>>;
  /** USD→THB. */
  fx?: MarketSeries;
}

const addDays = (d: ISODate, n: number): ISODate =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The latest weekly close known by `asOf`, dated by its Friday (or the fetch day, for a week still running). */
export function closeOn(s: MarketSeries | undefined, asOf: ISODate): { price: number; asOf: ISODate } | null {
  if (!s) return null;
  for (let i = s.rows.length - 1; i >= 0; i--) {
    const [monday, price] = s.rows[i]!;
    const friday = addDays(monday, 4);
    const date = friday < s.fetchedOn ? friday : s.fetchedOn;
    if (date <= asOf && Number.isFinite(price) && price > 0) return { price, asOf: date };
  }
  return null;
}

const DAY_MS = 86_400_000;
const days = (from: ISODate, to: ISODate) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
const ratio = (a: number, b: number): number | null => (b > 0 ? a / b : null);

/** The latest statement on or before `asOf` that lists holdings. */
function latestStatement(docs: PnlInput['docs'], asOf: ISODate) {
  let best: NonNullable<StatementDoc['statement']> | null = null;
  for (const d of docs) {
    const s = d.statement;
    if (d.docType !== 'OFFSHORE_MONTHLY_STATEMENT' || d.ignoredAt || d.voidedBy || !s?.holdings) continue;
    if (s.asOf <= asOf && (!best || s.asOf > best.asOf)) best = s;
  }
  return best;
}

function bucketOf(d: number): HoldBucket['key'] {
  if (d <= 7) return 'week';
  if (d <= 30) return 'month';
  if (d <= 90) return 'quarter';
  if (d <= 365) return 'year';
  return 'longer';
}

/** One point per sale: the FIFO matches of a sale folded together. */
function sellPoints(matches: readonly RealizedMatch[], thb: boolean, from?: ISODate): SellPoint[] {
  const bySale = new Map<string, RealizedMatch[]>();
  for (const m of matches) {
    if (from && m.sellDate < from) continue;
    const list = bySale.get(m.sellTxId);
    if (list) list.push(m);
    else bySale.set(m.sellTxId, [m]);
  }
  return [...bySale].map(([txId, ms]) => {
    const cost = Decimal.sum(...ms.map((m) => (thb ? m.costTHB : m.costCcy))).toNumber();
    const gain = Decimal.sum(...ms.map((m) => (thb ? m.gainTHB : m.gainCcy))).toNumber();
    const dated = ms.filter((m) => m.openDate);
    const weight = dated.reduce((s, m) => s + Math.abs(Number(m.costCcy)), 0);
    const held = dated.reduce((s, m) => s + Math.abs(Number(m.costCcy)) * days(m.openDate!, m.sellDate), 0);
    return {
      txId,
      symbol: ms[0]!.symbol,
      date: ms[0]!.sellDate,
      days: weight > 0 ? Math.round(held / weight) : 0,
      cost,
      gain,
      returnPct: ratio(gain, cost),
    };
  });
}

export function buildPnl(p: PnlInput): PnlModel {
  const thb = p.currency === 'THB';
  const statement = latestStatement(p.docs, p.asOf);
  const statementPrices: Record<string, { price: string; asOf: ISODate }> = {};
  for (const h of statement?.holdings ?? []) {
    if (!statement) continue;
    const pos = p.ledger.positions.find((x) => x.market === 'OFFSHORE' && x.symbol === h.symbol);
    // An own trade after the statement is newer than its month-end price.
    if (h.priceUSD && pos && statement.asOf >= pos.lastTradeDate) {
      statementPrices[`OFFSHORE|${h.symbol}`] = { price: h.priceUSD, asOf: statement.asOf };
    }
  }
  // A fetched close beats the statement only when it is newer than both the statement and the last own trade.
  const marketPrices: Record<string, { price: string; asOf: ISODate }> = {};
  for (const pos of p.ledger.positions) {
    const c = closeOn(p.market?.stocks[pos.symbol], p.asOf);
    const st = statementPrices[`${pos.market}|${pos.symbol}`];
    if (c && c.asOf >= pos.lastTradeDate && (!st || c.asOf > st.asOf)) {
      marketPrices[pos.symbol] = { price: String(c.price), asOf: c.asOf };
    }
  }
  const lastTrade = p.ledger.positions.reduce((m, x) => (x.lastTradeDate > m ? x.lastTradeDate : m), '');
  const statementFx = statement?.fxBot && statement.asOf >= lastTrade ? statement.fxBot : undefined;
  const marketFx = closeOn(p.market?.fx, p.asOf);
  const fxNow =
    marketFx && marketFx.asOf >= lastTrade && (!statementFx || marketFx.asOf > statement!.asOf)
      ? String(marketFx.price)
      : statementFx;
  const open = unrealized(
    p.ledger.positions,
    {
      market: marketPrices,
      statement: statementPrices,
      ...(fxNow ? { fxNow } : {}),
    },
    p.ledger.splits,
  );

  const held: HeldReturn[] = open
    .map((u, i) => {
      const pos = p.ledger.positions[i]!;
      return {
        symbol: u.symbol,
        // THB value unknown (no FX): 0 here, the row's returnPct is in the trade currency and still valid.
        value: Number((thb ? u.marketValueTHB : u.marketValueCcy) ?? 0),
        cost: Number(thb ? pos.costBasisTHB : pos.costBasisCcy),
        returnPct: ratio(Number(u.unrealizedCcy), Number(pos.costBasisCcy)),
        priceSource: u.priceSource,
        priceAsOf: u.priceAsOf,
      };
    })
    .sort((a, b) => (b.returnPct ?? -Infinity) - (a.returnPct ?? -Infinity));

  const sells = sellPoints(p.ledger.matches, thb, p.from);
  const realizedBy = new Map<string, number>();
  for (const s of sells) realizedBy.set(s.symbol, (realizedBy.get(s.symbol) ?? 0) + s.gain);
  // A holding whose THB value is unknown (no FX) is left out of THB totals rather than counted as a loss.
  const unrealizedBy = new Map(
    open.flatMap((u): [string, number][] => {
      const v = thb ? u.unrealizedTHB : u.unrealizedCcy;
      return v === null ? [] : [[u.symbol, Number(v)]];
    }),
  );
  const tickers = [...new Set([...realizedBy.keys(), ...unrealizedBy.keys()])]
    .map((symbol) => {
      const r = realizedBy.get(symbol) ?? 0;
      const u = unrealizedBy.get(symbol) ?? 0;
      return { symbol, realized: r, unrealized: u, total: r + u, held: unrealizedBy.has(symbol) };
    })
    .sort((a, b) => b.total - a.total || a.symbol.localeCompare(b.symbol));

  const themeOf = (s: string) => p.sectorFor[s] ?? sectorOf(s) ?? 'Unknown';
  const themes = new Map<ThemePnl['name'], { bought: number; total: number; value: number }>();
  const theme = (s: string) => {
    const k = themeOf(s);
    if (!themes.has(k)) themes.set(k, { bought: 0, total: 0, value: 0 });
    return themes.get(k)!;
  };
  const amount = (t: Transaction) => Number((thb ? t.total.thb : t.total.ccy) ?? 0);
  for (const t of p.trades) if (t.type === 'BUY') theme(t.symbol).bought += amount(t);
  for (const x of tickers) theme(x.symbol).total += x.total;
  for (const h of held) theme(h.symbol).value += h.value;
  const types = new Map<AssetType, number>();
  open.forEach((u, i) => {
    const pos = p.ledger.positions[i]!;
    const v = thb ? u.marketValueTHB : u.marketValueCcy;
    if (v === null) return;
    const value = Number(v);
    const k = assetTypeOf(pos, themeOf(pos.symbol));
    types.set(k, (types.get(k) ?? 0) + value);
  });

  const index = new Map(p.months.map((m, i) => [m, i]));
  const gain = p.months.map(() => 0);
  const count = p.months.map(() => 0);
  for (const s of sells) {
    const i = index.get(s.date.slice(0, 7));
    if (i === undefined) continue;
    gain[i]! += s.gain;
    count[i]!++;
  }
  const buys = p.months.map(() => 0);
  const sold = p.months.map(() => 0);
  for (const t of p.trades) {
    const i = index.get(t.tradeDate.slice(0, 7));
    if (i === undefined) continue;
    if (t.type === 'BUY') buys[i]!++;
    else if (t.type === 'SEL') sold[i]!++;
  }

  const buckets: HoldBucket[] = (['week', 'month', 'quarter', 'year', 'longer'] as const).map((key) => ({
    key,
    count: 0,
    wins: 0,
    gain: 0,
  }));
  for (const s of sells) {
    const b = buckets.find((x) => x.key === bucketOf(s.days))!;
    b.count++;
    b.gain += s.gain;
    if (s.gain > 0) b.wins++;
  }

  const splitSymbols = new Set((p.ledger.splits ?? []).map((s) => s.symbol));
  return {
    tickers,
    held,
    splitHeld: held.map((h) => h.symbol).filter((s) => splitSymbols.has(s)),
    capital: capitalRows(p.trades, open, amount, thb),
    themes: [...themes]
      .map(([name, v]) => ({ name, ...v, returnPct: ratio(v.total, v.bought) }))
      .sort((a, b) => b.value - a.value || b.bought - a.bought),
    assetTypes: [...types]
      .filter(([, value]) => value > 0)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value),
    monthlyRealized: { months: p.months, gain, count },
    sells: sells.sort((a, b) => a.date.localeCompare(b.date)),
    holdBuckets: buckets,
    activity: { months: p.months, buys, sells: sold },
    prices: {
      statement: held.filter((h) => h.priceSource === 'STATEMENT').length,
      lastTrade: held.filter((h) => h.priceSource === 'LAST_TRADE').length,
      market: held.filter((h) => h.priceSource === 'MARKET').length,
      statementAsOf: held.some((h) => h.priceSource === 'STATEMENT') ? statement!.asOf : null,
      marketAsOf:
        held
          .filter((h) => h.priceSource === 'MARKET')
          .map((h) => h.priceAsOf)
          .sort()[0] ?? null,
    },
  };
}

/**
 * Money put into each ticker (buys) against money back: sales plus what is still held is worth at the offline price.
 * A ticker still held whose value is unknown (no FX for THB) is left out rather than drawn as a total loss.
 */
function capitalRows(
  trades: readonly Transaction[],
  open: ReturnType<typeof unrealized>,
  amount: (t: Transaction) => number,
  thb: boolean,
): CapitalRow[] {
  const flows = new Map<string, { bought: number; proceeds: number }>();
  for (const t of trades) {
    if (t.type !== 'BUY' && t.type !== 'SEL') continue;
    const f = flows.get(t.symbol) ?? { bought: 0, proceeds: 0 };
    flows.set(
      t.symbol,
      t.type === 'BUY' ? { ...f, bought: f.bought + amount(t) } : { ...f, proceeds: f.proceeds + amount(t) },
    );
  }
  const valueOf = new Map(open.map((u) => [u.symbol, thb ? u.marketValueTHB : u.marketValueCcy]));
  return [...flows]
    .filter(([symbol, f]) => f.bought > 0 && valueOf.get(symbol) !== null)
    .map(([symbol, f]) => ({ symbol, ...f, valueNow: Number(valueOf.get(symbol) ?? 0) }))
    .sort((a, b) => b.bought - a.bought || a.symbol.localeCompare(b.symbol));
}
