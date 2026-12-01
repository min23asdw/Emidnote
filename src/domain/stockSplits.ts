import Decimal from 'decimal.js';
import type { DecStr, ISODate } from './types';
import type { SplitRatio } from './checks/holdingsCheck';

/**
 * Splits shown beside a trade's price, for display only (user feedback: a stock sold before an 8:1 split looked
 * wrong next to today's split-adjusted quotes). Nothing here touches the ledger, the tax model or exports: those keep
 * the price on the confirmation note. The statement-driven corporate actions (`corporateActions.ts`) only see stocks
 * still held at a month end; these come from the user or from Massive, so they also cover stocks sold beforehand.
 */

export type SplitSource = 'manual' | 'massive';

export interface StockSplit extends SplitRatio {
  id: string;
  symbol: string;
  /** First day the stock trades split-adjusted. */
  date: ISODate;
  source: SplitSource;
}

export interface SplitAdjustment {
  /** The splits after the trade, oldest first. */
  splits: StockSplit[];
  /** The price in today's shares. */
  price: DecStr;
  /** The units in today's shares. */
  units: DecStr;
}

export const splitId = (s: Pick<StockSplit, 'symbol' | 'date' | 'from' | 'to'>): string =>
  `${s.symbol}|${s.date}|${s.from}:${s.to}`;

/** New shares to old, as quoted: "8:1" for an 8-for-1 split, "1:60" for a 1-for-60 reverse split. */
export const ratioLabel = (r: SplitRatio): string => `${r.to}:${r.from}`;

export const isReverse = (r: SplitRatio): boolean => r.to < r.from;

const byDate = (a: StockSplit, b: StockSplit): number =>
  a.date.localeCompare(b.date) || a.symbol.localeCompare(b.symbol);

/** One split per symbol and day: the user's entries win over fetched ones, and a repeated fetched row counts once. */
export function mergeSplits(manual: readonly StockSplit[], fetched: readonly StockSplit[]): StockSplit[] {
  const byDay = new Map<string, StockSplit>();
  for (const s of [...manual, ...fetched]) {
    const day = `${s.symbol}|${s.date}`;
    if (!byDay.has(day)) byDay.set(day, s);
  }
  return [...byDay.values()].sort(byDate);
}

/** Splits that have taken effect by `today`; Massive also lists announced ones. */
export const splitsInEffect = (splits: readonly StockSplit[], today: ISODate): StockSplit[] =>
  splits.filter((s) => s.date <= today);

export function indexBySymbol(splits: readonly StockSplit[]): ReadonlyMap<string, StockSplit[]> {
  const out = new Map<string, StockSplit[]>();
  for (const s of splits) out.set(s.symbol, [...(out.get(s.symbol) ?? []), s]);
  return out;
}

/**
 * A trade restated in today's shares. A split counts when it took effect after the trade day; on its own day the
 * stock already trades split-adjusted. Null when nothing changes the share.
 */
export function splitAdjustment(
  splits: readonly StockSplit[] | undefined,
  tradeDate: ISODate,
  price: DecStr,
  units: DecStr,
): SplitAdjustment | null {
  const later = (splits ?? []).filter((s) => s.date > tradeDate).sort(byDate);
  if (!later.length || !price) return null;
  const factor = later.reduce((f, s) => f.mul(s.to).div(s.from), new Decimal(1));
  if (factor.eq(1)) return null;
  try {
    return {
      splits: later,
      price: new Decimal(price).div(factor).toString(),
      units: new Decimal(units || 0).mul(factor).toString(),
    };
  } catch {
    // A price the note didn't give as a number: show it as it is, unadjusted.
    return null;
  }
}
