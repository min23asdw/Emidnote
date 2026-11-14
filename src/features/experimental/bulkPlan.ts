import type { ISODate } from '@/domain/types';
import { bulkWeeks, MASSIVE_PER_MINUTE, type BulkWant } from './massive';
import { PER_MINUTE } from './twelveData';

/**
 * Which first fetches go to Massive instead of Twelve Data. The two quotas run side by side: Massive pays one request
 * per week (any number of tickers), Twelve Data one per ticker (any number of weeks). So recently bought tickers are
 * cheap on Massive and long histories are cheap on Twelve Data. Tickers are tried newest first; the split with the
 * earliest finish wins, then the one with fewer grouped requests (each answer is the whole US market, megabytes),
 * then the one with fewer Twelve Data requests (its free plan also caps a day at 800).
 */

/** Minutes of waiting for `calls` requests at `perMinute`: the first minute's batch goes out at once. */
const waitMinutes = (calls: number, perMinute: number): number => Math.floor(Math.max(calls - 1, 0) / perMinute);

type Score = readonly [minutes: number, bulkCalls: number, twelveCalls: number];

const better = (a: Score, b: Score): boolean => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! < b[i]!;
  return false;
};

const weeksOf = (w: BulkWant): ISODate[] => bulkWeeks([w]);

/**
 * `updates`: what Massive asks for anyway. `firsts`: first fetches it could serve (inside its plan). `twelveFixed`:
 * requests Twelve Data makes whatever is chosen (USD/THB, benchmarks, tickers outside the plan).
 */
export function chooseBulkFirsts<W extends BulkWant>(
  updates: readonly BulkWant[],
  firsts: readonly W[],
  twelveFixed: number,
): W[] {
  const order = [...firsts].sort((a, b) => b.start.localeCompare(a.start) || a.symbol.localeCompare(b.symbol));
  const weeks = new Set(bulkWeeks(updates));
  const score = (taken: number): Score => {
    const twelve = twelveFixed + order.length - taken;
    return [Math.max(waitMinutes(weeks.size, MASSIVE_PER_MINUTE), waitMinutes(twelve, PER_MINUTE)), weeks.size, twelve];
  };
  let best = { taken: 0, score: score(0) };
  order.forEach((w, i) => {
    for (const d of weeksOf(w)) weeks.add(d);
    const s = score(i + 1);
    if (better(s, best.score)) best = { taken: i + 1, score: s };
  });
  return order.slice(0, best.taken);
}
