import type { ISODate } from '../types';
import type { Dividend } from './types';

/**
 * W-8BEN (spec §7.8, changed in M6): Dime! files and renews the form for its customers at no cost, so the app no
 * longer asks for a signing date or counts down to an expiry. What is left is the one signal the records carry: a
 * dividend withheld at about 30% instead of the 15% treaty rate. No decimal.js here: the Dashboard uses this before
 * its first paint.
 */

/** Treaty rate is 15%; around 30% means the US had no valid W-8BEN on file. */
export const NO_TREATY_RATE = 0.25;

/** Dividends withheld at ≈ 30%: "check your W-8BEN status in the Dime app". A ratio, so a plain number is fine. */
export function dividendsWithoutTreaty<T extends Pick<Dividend, 'grossUSD' | 'whtUSD'>>(dividends: readonly T[]): T[] {
  return dividends.filter((d) => Number(d.grossUSD) > 0 && Number(d.whtUSD) / Number(d.grossUSD) >= NO_TREATY_RATE);
}

/** Today in Bangkok as an ISO date. */
export function todayBangkok(now = new Date()): ISODate {
  return new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
}
