import type { HeldReturn } from './pnlModel';

/**
 * The extra lines on the "unrealized gain" summary card, read from the held positions the P&L model already priced:
 * how many tickers are up or down, and the largest gains and losses by amount. Pure.
 */

export const TOP_GAINERS = 3;
export const TOP_LOSERS = 2;

export interface HeldGain {
  symbol: string;
  /** Value held − cost, in the dashboard's currency. */
  gain: number;
  returnPct: number | null;
}

export interface UnrealizedDigest {
  up: number;
  down: number;
  /** Largest gain first, at most TOP_GAINERS. */
  gainers: HeldGain[];
  /** Largest loss first, at most TOP_LOSERS. */
  losers: HeldGain[];
}

export function buildUnrealizedDigest(
  held: readonly Pick<HeldReturn, 'symbol' | 'value' | 'cost' | 'returnPct'>[],
): UnrealizedDigest {
  const rows = held.map((h) => ({ symbol: h.symbol, gain: h.value - h.cost, returnPct: h.returnPct }));
  const up = rows.filter((r) => r.gain > 0).sort((a, b) => b.gain - a.gain);
  const down = rows.filter((r) => r.gain < 0).sort((a, b) => a.gain - b.gain);
  return {
    up: up.length,
    down: down.length,
    gainers: up.slice(0, TOP_GAINERS),
    losers: down.slice(0, TOP_LOSERS),
  };
}

/** Blocks in the up/down bar on the card. */
export const SEGMENTS = 10;

/**
 * How many of the SEGMENTS blocks show tickers at a gain: the share rounded, but never all or none while both sides
 * have a ticker, so a lone loser (or gainer) still shows.
 */
export function upSegments(up: number, down: number, n = SEGMENTS): number {
  const total = up + down;
  if (total === 0) return 0;
  const k = Math.round((up / total) * n);
  if (up > 0 && down > 0) return Math.min(n - 1, Math.max(1, k));
  return k;
}
