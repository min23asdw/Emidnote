import type { WeeklyRows } from './twelveData';

/**
 * The fetch view's showcase: each finished series plays as a small price chart while the per-minute quota waits.
 * Twelve Data lets 8 requests through a minute, so a burst of 8 spread over the minute is 7.5 s each.
 */

/** Most points a showcase chart draws: enough for its shape, few enough to animate cheaply. */
export const SPARK_POINTS = 80;
/** Time on screen per symbol when the queue is no longer than one minute's batch. */
export const DWELL_MS = 7_500;
/** Shortest time on screen when a long backlog has to catch up (a fetch of many stored-then-updated series). */
export const MIN_DWELL_MS = 2_500;
/** One minute's batch of Twelve Data requests. */
const BATCH = 8;

/** The closes to draw, evenly thinned to at most `max` points; the first and last close are always kept. */
export function sparkOf(rows: WeeklyRows, max = SPARK_POINTS): number[] {
  const closes = rows.map(([, c]) => c).filter((c) => Number.isFinite(c) && c > 0);
  if (closes.length <= max) return closes;
  const step = (closes.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => closes[Math.round(i * step)]!);
}

/** How long the symbol now on screen stays, given how many are queued behind it. */
export function dwellFor(backlog: number): number {
  if (backlog <= BATCH) return DWELL_MS;
  return Math.max(MIN_DWELL_MS, Math.round((DWELL_MS * BATCH) / backlog));
}

/** Change from the first close to `value`, as a fraction (0.12 = +12%); 0 when there is no first close. */
export function changeFrom(values: readonly number[], value: number): number {
  const first = values[0];
  return first ? value / first - 1 : 0;
}

/** The close at fractional index `f` (0…n-1), linearly between its neighbours. */
export function valueAt(values: readonly number[], f: number): number {
  if (!values.length) return 0;
  const i = Math.max(0, Math.min(values.length - 1, f));
  const lo = Math.floor(i);
  const hi = Math.min(values.length - 1, lo + 1);
  return values[lo]! + (values[hi]! - values[lo]!) * (i - lo);
}
