import Decimal from 'decimal.js';
import type { SplitRatio } from './checks/holdingsCheck';
import type { ISODate, Transaction } from './types';

export interface SplitDayWarning {
  /** Trades on the split day whose price is still the old one. */
  count: number;
  /** The price before the split (the last trade before the day) and the one these trades were made at. */
  before: string;
  /** The day after: where the split would sit if those trades were really made the day before. */
  nextDay: ISODate;
}

const addDay = (d: ISODate): ISODate => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/**
 * The note's date can be a day off from the market's (an evening order in Thailand is the same US day; one after
 * midnight is the next Thai day), so a trade made just before a split can carry the split day. A trade on the split day
 * is counted as after the split. The prices tell when that is wrong: every trade of the day is nearer the price before
 * the split than the price the split makes (before ÷ ratio). Then the split probably sits a day later. A hint, never
 * applied by itself: markets move, and trades on a normal split day are at the new price.
 */
export function splitDayWarning(
  transactions: readonly Transaction[],
  symbol: string,
  split: SplitRatio,
  day: ISODate,
): SplitDayWarning | null {
  const mine = transactions
    .filter(
      (t) =>
        t.symbol === symbol &&
        t.market === 'OFFSHORE' &&
        !t.excludedReason &&
        !t.option &&
        (t.type === 'BUY' || t.type === 'SEL') &&
        Number(t.effectivePrice) > 0,
    )
    .sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));
  const onDay = mine.filter((t) => t.tradeDate === day);
  const prior = mine.filter((t) => t.tradeDate < day).at(-1);
  if (!onDay.length || !prior) return null;
  const old = new Decimal(prior.effectivePrice);
  const ratio = new Decimal(split.to).div(split.from); // shares after per share before
  const fresh = old.div(ratio);
  const oldLevel = (px: Decimal) => px.div(old).ln().abs().lt(px.div(fresh).ln().abs());
  if (!onDay.every((t) => oldLevel(new Decimal(t.effectivePrice)))) return null;
  return { count: onDay.length, before: old.toFixed(), nextDay: addDay(day) };
}
