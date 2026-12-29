import Decimal from 'decimal.js';
import type { ISODate } from './types';
import { ratioKeyOf, splitAccepts, splitDayRange, type SplitQuestion } from './corporateActions';

/**
 * A split read off raw (not split-adjusted) weekly closes: the close falls to about 1/r of the week before, with r
 * a ratio splits usually have. A real fall of that size in one week is rare, and the answer is only offered to the
 * user as a suggestion, and only when it also fits the notes (covers the sale, agrees with a later statement, lands
 * near the sale price), so a market drop alone never changes a cost.
 */

const COMMON = [1.5, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 20];
/** The week's own market move on top of the split. */
const TOLERANCE = 0.08;
const DAY = 86_400_000;

export interface PriceSplit {
  /** Monday of the week whose close is the first after the split. */
  week: ISODate;
  /** New shares per old share: 3 for a 3-for-1, 1.5 for a 3-for-2. */
  ratio: number;
}

const addDays = (iso: ISODate, n: number): ISODate =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

/** Weeks where the close fell to about 1/r of the previous week's, in consecutive weeks only. */
export function priceSplits(rows: readonly (readonly [ISODate, number])[]): PriceSplit[] {
  const out: PriceSplit[] = [];
  for (let i = 1; i < rows.length; i++) {
    const [prevWeek, prev] = rows[i - 1]!;
    const [week, next] = rows[i]!;
    if (!(prev > 0 && next > 0) || addDays(prevWeek, 7) !== week) continue;
    const r = prev / next;
    const hit = COMMON.find((c) => Math.abs(r - c) / c <= TOLERANCE);
    if (hit) out.push({ week, ratio: hit });
  }
  return out;
}

export interface PriceSuggestion {
  /** The answer key (see `ratioKeyOf`). */
  key: string;
  /** The split day when the notes decide it; absent when a purchase falls in the same week. */
  day?: ISODate;
  week: ISODate;
}

const asSplit = (ratio: number) => {
  // 1.5 → 3 for 2; whole ratios → n for 1.
  const whole = Number.isInteger(ratio);
  return whole ? { from: 1, to: ratio } : { from: 2, to: ratio * 2 };
};

/**
 * What the weekly closes suggest for a question, or null when nothing in the sale's window fits. Only one fitting
 * ratio is offered: two would be a guess.
 */
export function suggestFromPrices(
  q: SplitQuestion,
  rows: readonly (readonly [ISODate, number])[],
): PriceSuggestion | null {
  if (q.kind !== 'SPLIT') return null;
  const range = splitDayRange(q);
  const first = range?.min ?? q.lastBuy;
  const tradeDays = new Set((q.events ?? []).filter((e) => e.kind !== 'SPLIT').map((e) => e.date));
  const found: PriceSuggestion[] = [];
  for (const c of priceSplits(rows)) {
    // The split fell in the week of `c.week` (Monday to Sunday): after the first trade, by the sale.
    const sunday = addDays(c.week, 6);
    if (sunday <= first || c.week > q.sellDate) continue;
    const ratio = new Decimal(c.ratio);
    const inWeek = [...tradeDays].filter((d) => d >= c.week && d <= sunday);
    if (!range) {
      if (splitAccepts(q, ratio, q.sellDate)) found.push({ key: ratioKeyOf(asSplit(c.ratio)), week: c.week });
      continue;
    }
    // A purchase inside that week could be on either side of the split: the user picks the day then.
    const day = c.week > range.min ? c.week : addDays(range.min, 1);
    if (day > range.max) continue;
    if (inWeek.length) {
      if (splitAccepts(q, ratio, day)) found.push({ key: ratioKeyOf(asSplit(c.ratio)), week: c.week });
    } else if (splitAccepts(q, ratio, day)) found.push({ key: ratioKeyOf(asSplit(c.ratio)), day, week: c.week });
  }
  const keys = new Set(found.map((f) => f.key));
  return keys.size === 1 ? found[0]! : null;
}
