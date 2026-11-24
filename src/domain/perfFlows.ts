import type { ISODate } from './types';
import { mondayOf, type PerfResult, type PerfSplit, type PerfTrade } from './performance';

/**
 * Money in and out by month, the 12-month rolling return, and the outcome of every sale (Experimental page).
 * Plain numbers, like performance.ts; each function is one pass over its input.
 */

const DAY = 86_400_000;
/** Weeks in the rolling return window. */
export const ROLLING_WEEKS = 52;
/** Below this many units (today's terms) a lot counts as used up. */
const UNIT_DUST = 1e-9;

export interface MonthlyFlows {
  /** "2024-03", every calendar month from the first week to the last. */
  months: string[];
  /** THB bought that month (≥ 0). */
  inflow: number[];
  /** THB sale proceeds that month, as a negative number (≤ 0). */
  outflow: number[];
  /** Portfolio value at the month's last week (THB). */
  value: number[];
}

/** Money put in and taken out per calendar month, with the portfolio value at each month's end. */
export function monthlyFlows(
  trades: readonly PerfTrade[],
  r: Pick<PerfResult, 'weeks' | 'fx' | 'value'>,
): MonthlyFlows {
  const months: string[] = [];
  const at = new Map<string, number>();
  const value: number[] = [];
  const weekAt = new Map<ISODate, number>();
  r.weeks.forEach((w, i) => {
    weekAt.set(w, i);
    const m = w.slice(0, 7);
    let k = at.get(m);
    if (k === undefined) {
      k = months.length;
      at.set(m, k);
      months.push(m);
      value.push(0);
    }
    value[k] = r.value[i] ?? 0;
  });
  const inflow = months.map(() => 0);
  const outflow = months.map(() => 0);
  for (const t of trades) {
    if (t.type !== 'BUY' && t.type !== 'SEL') continue;
    const k = at.get(t.date.slice(0, 7));
    if (k === undefined) continue;
    const thb = Math.abs(t.flowTHB ?? t.flowUSD * (r.fx[weekAt.get(mondayOf(t.date)) ?? -1] ?? 0));
    if (t.type === 'BUY') inflow[k]! += thb;
    else outflow[k]! -= thb;
  }
  return { months, inflow, outflow, value };
}

export interface RollingReturns {
  /** Portfolio return over the last ROLLING_WEEKS weeks, null before 52 weeks of history or when nothing was held. */
  portfolio: (number | null)[];
  benchmarks: { symbol: string; values: (number | null)[] }[];
}

const window = (cum: readonly (number | null)[], i: number): number | null => {
  const a = cum[i - ROLLING_WEEKS];
  const b = cum[i];
  return a == null || b == null ? null : (1 + b) / (1 + a) - 1;
};

/** (1 + twr now) ÷ (1 + twr 52 weeks ago) − 1 for the portfolio and each benchmark. */
export function rollingReturns(
  r: Pick<PerfResult, 'weeks' | 'value' | 'twr'> & {
    benchmarks: readonly Pick<PerfResult['benchmarks'][number], 'symbol' | 'twr'>[];
  },
): RollingReturns {
  const n = r.weeks.length;
  const run = (cum: readonly (number | null)[], held?: (i: number) => boolean) =>
    Array.from({ length: n }, (_, i) => (i < ROLLING_WEEKS || (held && !held(i)) ? null : window(cum, i)));
  return {
    // A window that starts before the first buy would mix flat weeks into the return.
    portfolio: run(r.twr, (i) => (r.value[i - ROLLING_WEEKS] ?? 0) > 1e-9),
    benchmarks: r.benchmarks.map((b) => ({ symbol: b.symbol, values: run(b.twr) })),
  };
}

export interface SellOutcome {
  date: ISODate;
  symbol: string;
  /** Amount-weighted average days the matched lots were held. */
  days: number;
  /** Proceeds ÷ matched cost − 1, in USD. */
  ret: number;
  amountTHB: number;
  /** Units sold, in today's share terms. */
  units: number;
}

interface Lot {
  units: number;
  /** USD cost per unit, today's share terms. */
  cost: number;
  day: number;
}

const dayOf = (d: ISODate) => Date.parse(`${d}T00:00:00Z`) / DAY;
const takes = (t: PerfTrade) => t.type === 'BUY' || t.type === 'IN';

/**
 * One outcome per sale, lots matched first in, first out in today's share terms (a later split multiplies the shares
 * and divides their price). IN adds a lot at its price; OUT uses lots up like a sale but gives no point. A sale with
 * nothing to match is skipped; one that is larger than the lots left counts the part it could match.
 */
export function sellOutcomes(
  trades: readonly PerfTrade[],
  splits: readonly PerfSplit[],
  r: Pick<PerfResult, 'weeks' | 'fx'>,
): SellOutcome[] {
  const splitsOf = new Map<string, PerfSplit[]>();
  for (const s of splits) splitsOf.set(s.symbol, [...(splitsOf.get(s.symbol) ?? []), s]);
  const factor = (symbol: string, date: ISODate) =>
    (splitsOf.get(symbol) ?? []).reduce((f, s) => (s.date > date ? f * s.ratio : f), 1);
  const weekAt = new Map(r.weeks.map((w, i) => [w, i] as const));
  // Buys before sales on the same day, so a same-day round trip has something to match.
  const ordered = trades
    .map((t, k) => ({ t, k }))
    .sort((a, b) => a.t.date.localeCompare(b.t.date) || +!takes(a.t) - +!takes(b.t) || a.k - b.k)
    .map((x) => x.t);

  const lots = new Map<string, { list: Lot[]; head: number }>();
  const out: SellOutcome[] = [];
  for (const t of ordered) {
    const f = factor(t.symbol, t.date);
    const q = lots.get(t.symbol) ?? { list: [], head: 0 };
    lots.set(t.symbol, q);
    if (takes(t)) {
      q.list.push({ units: t.units * f, cost: Math.max(0, t.price) / f, day: dayOf(t.date) });
      continue;
    }
    const want = t.units * f;
    let left = want;
    let cost = 0;
    let heldUnitDays = 0;
    const today = dayOf(t.date);
    while (left > UNIT_DUST && q.head < q.list.length) {
      const lot = q.list[q.head]!;
      const used = Math.min(lot.units, left);
      cost += used * lot.cost;
      heldUnitDays += used * (today - lot.day);
      lot.units -= used;
      left -= used;
      if (lot.units <= UNIT_DUST) q.head++;
    }
    const matched = want - left;
    if (t.type !== 'SEL' || matched <= UNIT_DUST || cost <= 0) continue;
    const proceeds = (t.flowUSD !== 0 ? Math.abs(t.flowUSD) : t.units * t.price) * (matched / want);
    const fx = t.flowTHB !== null ? 0 : (r.fx[weekAt.get(mondayOf(t.date)) ?? -1] ?? 0);
    out.push({
      date: t.date,
      symbol: t.symbol,
      days: heldUnitDays / matched,
      ret: proceeds / cost - 1,
      amountTHB: Math.abs(t.flowTHB ?? t.flowUSD * fx),
      units: matched,
    });
  }
  return out;
}

export interface SellSummary {
  count: number;
  /** Share of sales above zero; null without sales. */
  winRate: number | null;
  medianDays: number | null;
}

export function sellSummary(sales: readonly SellOutcome[]): SellSummary {
  if (sales.length === 0) return { count: 0, winRate: null, medianDays: null };
  const days = sales.map((s) => s.days).sort((a, b) => a - b);
  const mid = days.length >> 1;
  return {
    count: sales.length,
    winRate: sales.filter((s) => s.ret > 0).length / sales.length,
    medianDays: days.length % 2 ? days[mid]! : (days[mid - 1]! + days[mid]!) / 2,
  };
}
