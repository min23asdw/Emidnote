import type { ISODate } from './types';
import { mondayOf, type PerfResult, type PerfTrade } from './performance';

/**
 * More views of the weekly performance (Experimental page): a month × year return grid, the THB return split into
 * the stocks' USD price move and the baht's move, and the money-weighted return (XIRR). Plain numbers, like
 * performance.ts.
 */

const DAY = 86_400_000;
const YEAR_DAYS = 365;

export interface MonthlyGrid {
  years: number[];
  /** [year][month 0–11]: the portfolio's chained weekly return; null in months with nothing held. */
  values: (number | null)[][];
  /** The year's chained return over the months held; null when nothing was held that year. */
  yearTotal: (number | null)[];
}

export interface FxSplit {
  years: number[];
  /** Portfolio return in THB. */
  total: number[];
  /** The same holdings' return in USD (price only). */
  price: number[];
  /** total − price: what the baht's move added (or took away), the cross term included. */
  fx: number[];
}

/** A week counts when something was held at its start (its return is then a real return, not a first-buy zero). */
const heldAt = (r: Pick<PerfResult, 'value'>, i: number) => i > 0 && (r.value[i - 1] ?? 0) > 1e-9;

/** Each week's return is placed in the month of that week's Monday (the date its close is taken). */
export function monthlyGrid(r: Pick<PerfResult, 'weeks' | 'value' | 'weekReturns'>): MonthlyGrid {
  const years = [...new Set(r.weeks.map((w) => Number(w.slice(0, 4))))].sort((a, b) => a - b);
  const growth = years.map(() => Array.from({ length: 12 }, () => null as number | null));
  r.weeks.forEach((w, i) => {
    if (!heldAt(r, i)) return;
    const y = years.indexOf(Number(w.slice(0, 4)));
    const m = Number(w.slice(5, 7)) - 1;
    growth[y]![m] = (growth[y]![m] ?? 1) * (1 + r.weekReturns[i]!);
  });
  const values = growth.map((row) => row.map((g) => (g === null ? null : g - 1)));
  const yearTotal = growth.map((row) => {
    const held = row.filter((g): g is number => g !== null);
    return held.length ? held.reduce((p, g) => p * g, 1) - 1 : null;
  });
  return { years, values, yearTotal };
}

/**
 * Per year: (1 + r_THB) = (1 + r_USD)(1 + r_FX) each week, r_FX being the week's change in USD→THB (every holding
 * here is priced in USD). The price part chains r_USD; the FX part is the rest, so the two bars add up to the total.
 */
export function fxSplit(r: Pick<PerfResult, 'weeks' | 'value' | 'weekReturns' | 'fx'>): FxSplit {
  const byYear = new Map<number, { thb: number; usd: number }>();
  r.weeks.forEach((w, i) => {
    if (!heldAt(r, i)) return;
    const prev = r.fx[i - 1] ?? 0;
    const now = r.fx[i] ?? 0;
    const rFx = prev > 0 && now > 0 ? now / prev - 1 : 0;
    const rThb = r.weekReturns[i]!;
    const y = Number(w.slice(0, 4));
    const g = byYear.get(y) ?? { thb: 1, usd: 1 };
    byYear.set(y, { thb: g.thb * (1 + rThb), usd: g.usd * ((1 + rThb) / (1 + rFx)) });
  });
  const years = [...byYear.keys()].sort((a, b) => a - b);
  const total = years.map((y) => byYear.get(y)!.thb - 1);
  const price = years.map((y) => byYear.get(y)!.usd - 1);
  return { years, total, price, fx: total.map((t, i) => t - price[i]!) };
}

export interface CashFlow {
  date: ISODate;
  /** From the investor's side: money put in is negative, money taken out (and the value at the end) positive. */
  amount: number;
}

const yearsBetween = (a: ISODate, b: ISODate) =>
  (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY / YEAR_DAYS;

function npv(flows: readonly CashFlow[], rate: number): number {
  const t0 = flows[0]!.date;
  return flows.reduce((s, f) => s + f.amount / (1 + rate) ** yearsBetween(t0, f.date), 0);
}

/**
 * The annual rate that makes the flows' present value zero (Excel's XIRR, actual/365). Solved by bisection, which
 * always converges once the bracket changes sign. Null with fewer than two flows, no sign change, or under a year
 * (an annual rate over a few weeks mostly magnifies noise, as with CAGR).
 */
export function xirr(input: readonly CashFlow[]): number | null {
  const flows = [...input].filter((f) => Number.isFinite(f.amount) && f.amount !== 0);
  flows.sort((a, b) => a.date.localeCompare(b.date));
  if (flows.length < 2) return null;
  if (!flows.some((f) => f.amount < 0) || !flows.some((f) => f.amount > 0)) return null;
  if (yearsBetween(flows[0]!.date, flows.at(-1)!.date) < 1) return null;
  let lo = -0.9999;
  let hi = 1;
  while (npv(flows, hi) > 0 && hi < 1e6) hi *= 2;
  const fLo = npv(flows, lo);
  const fHi = npv(flows, hi);
  if (!Number.isFinite(fLo) || !Number.isFinite(fHi) || Math.sign(fLo) === Math.sign(fHi)) return null;
  for (let k = 0; k < 200 && hi - lo > 1e-10; k++) {
    const mid = (lo + hi) / 2;
    if (Math.sign(npv(flows, mid)) === Math.sign(fLo)) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * The portfolio's money-weighted return: buys in, sales out (THB; when a note had none, the rate of the trade's week,
 * as weeklyPerformance values it), and the value held in the last week as the final inflow, dated no earlier than the
 * last trade it already counts.
 */
export function portfolioXirr(
  trades: readonly PerfTrade[],
  r: Pick<PerfResult, 'weeks' | 'value' | 'fx'>,
): number | null {
  if (!r.weeks.length) return null;
  const lastFx = r.fx.at(-1) ?? 0;
  const weekIndex = new Map(r.weeks.map((w, i) => [w, i] as const));
  const rateAt = (date: ISODate): number => r.fx[weekIndex.get(mondayOf(date)) ?? -1] ?? lastFx;
  const flows: CashFlow[] = trades
    .filter((t) => t.type === 'BUY' || t.type === 'SEL')
    .map((t) => {
      const thb = Math.abs(t.flowTHB ?? t.flowUSD * rateAt(t.date));
      return { date: t.date, amount: t.type === 'BUY' ? -thb : thb };
    });
  const lastTrade = flows.reduce<ISODate>((m, f) => (f.date > m ? f.date : m), r.weeks.at(-1)!);
  flows.push({ date: lastTrade, amount: r.value.at(-1) ?? 0 });
  return xirr(flows);
}
