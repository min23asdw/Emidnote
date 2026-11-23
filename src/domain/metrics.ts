import { D, type Dec, str } from '@/domain/decimal';
import type { DecStr, ISODate, Transaction } from './types';
import type { Position, Split } from './lots';
import { mondayOf } from './performance';

/**
 * Dashboard metrics (spec §5.4). Money sums use Decimal; ratios, scores and statistics (HHI, CV, DBI,
 * percentiles) are plain numbers because they are shown as percentages, not added up as money.
 * Every function ignores rows that don't count (excludedReason) and works on whatever market the caller passes.
 */

const thb = (v: DecStr | null): Dec => new D(v ?? 0);

const counted = (txs: readonly Transaction[]) => txs.filter((t) => !t.excludedReason);
const buys = (txs: readonly Transaction[]) => counted(txs).filter((t) => t.type === 'BUY');
const byDate = (a: Transaction, b: Transaction) => a.tradeDate.localeCompare(b.tradeDate) || a.id.localeCompare(b.id);
const month = (d: ISODate) => d.slice(0, 7);

function groupBy<T>(xs: readonly T[], key: (x: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const x of xs) {
    const k = key(x);
    const list = out.get(k);
    if (list) list.push(x);
    else out.set(k, [x]);
  }
  return out;
}

// ---------- invested capital ----------

export interface InvestedPoint {
  date: ISODate;
  /** Σ BUY total.thb − Σ SEL total.thb, cumulative. */
  investedTHB: DecStr;
  /** The same in the trade currency (USD offshore), for "THB vs USD" (spec §6.2 #10). */
  investedCcy: DecStr;
}

/** Net invested capital over time: one point per trade date (spec §5.4). */
export function investedSeries(txs: readonly Transaction[]): InvestedPoint[] {
  let t = new D(0);
  let c = new D(0);
  const out: InvestedPoint[] = [];
  for (const [date, day] of groupBy(
    counted(txs)
      .filter((x) => x.type === 'BUY' || x.type === 'SEL')
      .sort(byDate),
    (x) => x.tradeDate,
  )) {
    for (const x of day) {
      const sign = x.type === 'BUY' ? 1 : -1;
      t = t.plus(thb(x.total.thb).mul(sign));
      c = c.plus(new D(x.total.ccy).mul(sign));
    }
    out.push({ date, investedTHB: str(t), investedCcy: str(c) });
  }
  return out;
}

// ---------- fees and FX ----------

export interface FeeStat {
  key: string;
  feeTHB: DecStr;
  grossTHB: DecStr;
  /** fee / gross, as a fraction (0.0015 = 0.15%); null when gross is 0. */
  pct: number | null;
}

function feeStat(key: string, xs: readonly Transaction[]): FeeStat {
  const fee = xs.reduce((s, x) => s.plus(thb(x.feeInclVat.thb)), new D(0));
  const gross = xs.reduce((s, x) => s.plus(thb(x.gross.thb)), new D(0));
  return { key, feeTHB: str(fee), grossTHB: str(gross), pct: gross.isZero() ? null : fee.div(gross).toNumber() };
}

/** Fee % per month and per ticker over BUY and SEL (spec §5.4). */
export function feeStats(txs: readonly Transaction[]): { total: FeeStat; byMonth: FeeStat[]; bySymbol: FeeStat[] } {
  const trades = counted(txs).filter((x) => x.type === 'BUY' || x.type === 'SEL');
  return {
    total: feeStat('all', trades),
    byMonth: [...groupBy(trades, (x) => month(x.tradeDate))]
      .map(([k, xs]) => feeStat(k, xs))
      .sort((a, b) => a.key.localeCompare(b.key)),
    bySymbol: [...groupBy(trades, (x) => x.symbol)]
      .map(([k, xs]) => feeStat(k, xs))
      .sort((a, b) => a.key.localeCompare(b.key)),
  };
}

/** Effective FX paid per month: Σ gross.thb / Σ gross.ccy of offshore BUYs (spec §5.4). */
export function effectiveFxByMonth(txs: readonly Transaction[]): { month: string; fx: DecStr }[] {
  const offshore = buys(txs).filter((x) => x.market === 'OFFSHORE' && x.gross.thb !== null);
  return [...groupBy(offshore, (x) => month(x.tradeDate))]
    .map(([m, xs]) => {
      const t = xs.reduce((s, x) => s.plus(thb(x.gross.thb)), new D(0));
      const c = xs.reduce((s, x) => s.plus(x.gross.ccy), new D(0));
      return { month: m, fx: c.isZero() ? null : str(t.div(c)) };
    })
    .filter((x): x is { month: string; fx: DecStr } => x.fx !== null)
    .sort((a, b) => a.month.localeCompare(b.month));
}

// ---------- concentration ----------

export interface Concentration {
  /** Herfindahl index on the 0–10,000 scale: < 1,500 diversified, 1,500–2,500 moderate, > 2,500 concentrated. */
  hhi: number;
  level: 'DIVERSIFIED' | 'MODERATE' | 'CONCENTRATED';
  effectiveN: number;
  top1: number;
  top3: number;
  top5: number;
  weights: { symbol: string; weight: number; costBasisTHB: DecStr }[];
}

/** HHI, Effective N and Top-N share of cost basis (spec §5.4); null with no holdings. */
export function concentration(positions: readonly Position[]): Concentration | null {
  const total = positions.reduce((s, p) => s.plus(p.costBasisTHB), new D(0));
  if (total.lte(0)) return null;
  const weights = positions
    .map((p) => ({
      symbol: p.symbol,
      weight: new D(p.costBasisTHB).div(total).toNumber(),
      costBasisTHB: p.costBasisTHB,
    }))
    .sort((a, b) => b.weight - a.weight);
  const h = weights.reduce((s, w) => s + w.weight * w.weight, 0);
  const top = (n: number) => weights.slice(0, n).reduce((s, w) => s + w.weight, 0);
  const hhi = h * 10_000;
  return {
    hhi,
    level: hhi < 1500 ? 'DIVERSIFIED' : hhi <= 2500 ? 'MODERATE' : 'CONCENTRATED',
    effectiveN: 1 / h,
    top1: top(1),
    top3: top(3),
    top5: top(5),
    weights,
  };
}

// ---------- DCA, streaks ----------

function cv(xs: readonly number[]): number {
  const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
  if (mean === 0) return 0;
  const variance = xs.reduce((s, x) => s + (x - mean) ** 2, 0) / xs.length;
  return Math.sqrt(variance) / mean;
}

const daysBetween = (a: ISODate, b: ISODate) =>
  (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000;

export interface DcaScore {
  symbol: string;
  buyDays: number;
  cvGap: number;
  cvAmount: number;
  /** 100 × (1 − min(1, (CVgap + CVamt) / 2)); 100 = perfectly regular. */
  score: number;
}

/**
 * DCA consistency per ticker bought on ≥ 3 different days (spec §5.4). Buys on the same day are one purchase,
 * otherwise a split order would look like a zero-day gap.
 */
export function dcaConsistency(txs: readonly Transaction[]): DcaScore[] {
  const out: DcaScore[] = [];
  for (const [symbol, xs] of groupBy(buys(txs), (x) => x.symbol)) {
    const days = [...groupBy(xs, (x) => x.tradeDate)]
      .map(([date, ds]) => ({ date, amount: ds.reduce((s, x) => s.plus(thb(x.total.thb)), new D(0)).toNumber() }))
      .sort((a, b) => a.date.localeCompare(b.date));
    if (days.length < 3) continue;
    const gaps = days.slice(1).map((d, i) => daysBetween(days[i]!.date, d.date));
    const cvGap = cv(gaps);
    const cvAmount = cv(days.map((d) => d.amount));
    out.push({ symbol, buyDays: days.length, cvGap, cvAmount, score: 100 * (1 - Math.min(1, (cvGap + cvAmount) / 2)) });
  }
  return out.sort((a, b) => b.score - a.score || a.symbol.localeCompare(b.symbol));
}

function shiftMonth(m: string, by: 1 | -1): string {
  const [y, mm] = m.split('-').map(Number) as [number, number];
  const n = y * 12 + (mm - 1) + by;
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`;
}
function shiftWeek(w: string, by: 1 | -1): string {
  const t = new Date(`${w}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + 7 * by);
  return t.toISOString().slice(0, 10);
}

function runs(periods: readonly string[], shift: (p: string, by: 1 | -1) => string, current: string) {
  const set = new Set(periods);
  let max = 0;
  let run = 0;
  let prev: string | null = null;
  for (const p of [...set].sort()) {
    run = prev !== null && shift(prev, 1) === p ? run + 1 : 1;
    max = Math.max(max, run);
    prev = p;
  }
  // The current streak survives a period that has only just begun without a buy yet.
  let p = set.has(current) ? current : shift(current, -1);
  let cur = 0;
  while (set.has(p)) {
    cur++;
    p = shift(p, -1);
  }
  return { current: cur, max };
}

/** Consecutive months / ISO weeks with at least one BUY: current and longest (spec §5.4). */
export function streaks(
  txs: readonly Transaction[],
  today: ISODate,
): { monthly: { current: number; max: number }; weekly: { current: number; max: number } } {
  const dates = buys(txs).map((x) => x.tradeDate);
  return {
    monthly: runs(dates.map(month), shiftMonth, month(today)),
    weekly: runs(dates.map(mondayOf), shiftWeek, mondayOf(today)),
  };
}

// ---------- Dip-Buy Index ----------

/** One buy made while already holding: how far below (+) or above (−) the average cost it was, and its size. */
export interface DipBuyPoint {
  txId: string;
  symbol: string;
  date: ISODate;
  /** (avg − p) / avg: 0.1 = 10% below the average cost before the buy. */
  belowAvg: number;
  amountTHB: number;
}

export interface DipBuyTicker {
  symbol: string;
  buys: number;
  /** Share of buys (with a previous own trade) more than θ below the previous own trade price. */
  dipVsLast: number | null;
  /** Share of buys (with an existing position) below the average cost before the buy. */
  dipVsAvg: number | null;
  /** 100 × (0.5·dipVsLast + 0.5·dipVsAvg); one side alone when the other has no data. */
  dbi: number | null;
  /** mean((avg − p) / avg) over the buys below average. */
  avgDownDepth: number | null;
  investedTHB: DecStr;
}

/**
 * Split-adjusted view of one trade: units and price on today's share count. A split dated after the trade scales it
 * (a split on the trade date is already in the trade's own numbers, as in the lot ledger).
 */
function splitFactor(t: Transaction, splits: readonly Split[]): number {
  let f = 1;
  for (const s of splits) {
    if (s.market === t.market && s.symbol === t.symbol && s.date > t.tradeDate) f *= Number(s.ratio);
  }
  return Number.isFinite(f) && f > 0 ? f : 1;
}

const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

/**
 * "ความบ้าช้อน" (spec §5.4). Uses only the user's own trades: p = effectivePrice (gross / units), never the printed
 * unitPrice. Offline this measures against prices the user traded at, not the market — the UI must say so.
 */
export function dipBuyIndex(
  txs: readonly Transaction[],
  theta = 0.02,
  splits: readonly Split[] = [],
): { tickers: DipBuyTicker[]; overall: number | null; points: DipBuyPoint[] } {
  const tickers: DipBuyTicker[] = [];
  const points: DipBuyPoint[] = [];
  for (const [symbol, xs] of groupBy(
    counted(txs).filter((x) => ['BUY', 'SEL', 'REW'].includes(x.type)),
    (x) => `${x.market}|${x.symbol}`,
  )) {
    const trades = xs.sort(byDate);
    let prev: number | null = null;
    let units = new D(0);
    let cost = new D(0);
    const vsLast: number[] = [];
    const vsAvg: number[] = [];
    const depth: number[] = [];
    let invested = new D(0);
    let n = 0;
    for (const t of trades) {
      const factor = splitFactor(t, splits);
      const tUnits = new D(t.units).mul(factor);
      const p = Number(t.effectivePrice) / factor;
      if (t.type === 'BUY') {
        n++;
        invested = invested.plus(thb(t.total.thb));
        if (prev !== null) vsLast.push(p < prev * (1 - theta) ? 1 : 0);
        // A position made only of free reward shares has no average cost to compare with (it would be ÷ 0).
        if (units.gt(0) && cost.gt(0)) {
          const avg = cost.div(units).toNumber();
          const below = p < avg;
          points.push({
            txId: t.id,
            symbol: t.symbol,
            date: t.tradeDate,
            belowAvg: (avg - p) / avg,
            amountTHB: thb(t.total.thb).toNumber(),
          });
          vsAvg.push(below ? 1 : 0);
          if (below) depth.push((avg - p) / avg);
        }
      }
      // Moving average cost (sells don't change it, spec §5.1 AVERAGE).
      if (t.type === 'BUY' || t.type === 'REW') {
        units = units.plus(tUnits);
        cost = cost.plus(t.gross.ccy).plus(t.feeInclVat.ccy);
      } else if (units.gt(0)) {
        const sold = D.min(units, tUnits);
        cost = cost.minus(cost.mul(sold).div(units));
        units = units.minus(sold);
      }
      if (t.type !== 'REW') prev = p;
    }
    if (n === 0) continue;
    const last = mean(vsLast);
    const avg = mean(vsAvg);
    const parts = [last, avg].filter((x): x is number => x !== null);
    tickers.push({
      symbol: symbol.split('|')[1]!,
      buys: n,
      dipVsLast: last,
      dipVsAvg: avg,
      dbi: parts.length ? (100 * parts.reduce((s, x) => s + x, 0)) / parts.length : null,
      avgDownDepth: mean(depth),
      investedTHB: str(invested),
    });
  }
  // Overall DBI: weighted by THB invested in each ticker.
  const scored = tickers.filter((x) => x.dbi !== null);
  const weight = scored.reduce((s, x) => s + Number(x.investedTHB), 0);
  const overall = weight > 0 ? scored.reduce((s, x) => s + x.dbi! * Number(x.investedTHB), 0) / weight : null;
  return {
    tickers: tickers.sort((a, b) => (b.dbi ?? -1) - (a.dbi ?? -1) || a.symbol.localeCompare(b.symbol)),
    overall,
    points,
  };
}

/** Where each buy's price sits between the cheapest (0) and dearest (1) price the user ever paid for it. */
export function buyPricePercentiles(
  txs: readonly Transaction[],
  splits: readonly Split[] = [],
): { txId: string; symbol: string; percentile: number }[] {
  const out: { txId: string; symbol: string; percentile: number }[] = [];
  for (const xs of groupBy(buys(txs), (x) => `${x.market}|${x.symbol}`).values()) {
    const prices = xs.map((x) => Number(x.effectivePrice) / splitFactor(x, splits));
    const lo = Math.min(...prices);
    const hi = Math.max(...prices);
    xs.forEach((x, i) =>
      out.push({ txId: x.id, symbol: x.symbol, percentile: hi === lo ? 0 : (prices[i]! - lo) / (hi - lo) }),
    );
  }
  return out;
}

// ---------- distributions ----------

/** Bin edges in THB for the trade size histogram (log scale, spec §5.4). */
export const SIZE_BINS = [0, 100, 300, 1_000, 3_000, 10_000, 30_000, 100_000, 300_000, 1_000_000] as const;

export function tradeSizeHistogram(txs: readonly Transaction[]): { from: number; to: number | null; count: number }[] {
  const bins = SIZE_BINS.map((from, i) => ({ from, to: SIZE_BINS[i + 1] ?? null, count: 0 }));
  for (const x of buys(txs)) {
    const v = thb(x.total.thb).toNumber();
    let i = bins.length - 1;
    while (i > 0 && v < bins[i]!.from) i--;
    bins[i]!.count++;
  }
  return bins;
}

/** BUY count per weekday of tradeDate, Monday first (documents carry no time of day). */
export function buysByWeekday(txs: readonly Transaction[]): number[] {
  const out = [0, 0, 0, 0, 0, 0, 0];
  for (const x of buys(txs)) out[(new Date(`${x.tradeDate}T00:00:00Z`).getUTCDay() + 6) % 7]!++;
  return out;
}
