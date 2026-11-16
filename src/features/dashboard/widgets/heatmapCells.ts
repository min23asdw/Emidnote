import type { ISODate } from '@/domain/types';

/** What the calendar heatmap shows: buys (green), sells (red), or both in split cells. */
export type HeatmapMode = 'buy' | 'sell' | 'both';
export const HEATMAP_MODES: readonly HeatmapMode[] = ['buy', 'sell', 'both'];

/** One calendar cell: date, money bought, money sold. */
export type HeatCell = [ISODate, number, number];

export interface HeatCells {
  cells: HeatCell[];
  maxBuy: number;
  maxSell: number;
}

/** Lightest shade a non-empty cell gets, so a tiny day is still visible next to an empty one. */
const MIN_OPACITY = 0.25;

/**
 * Merges the year's buy and sell days into one cell per date (oldest first), keeping only the days
 * the mode shows. Each side is scaled to its own busiest day, so sells are readable even when they are rare.
 */
export function heatCells(
  mode: HeatmapMode,
  buyDays: readonly [ISODate, number][],
  sellDays: readonly [ISODate, number][],
  year: number,
): HeatCells {
  const inYear = ([d]: [ISODate, number]) => d.startsWith(`${year}-`);
  const byDate = new Map<ISODate, HeatCell>();
  if (mode !== 'sell') for (const [d, v] of buyDays.filter(inYear)) byDate.set(d, [d, v, 0]);
  if (mode !== 'buy') {
    for (const [d, v] of sellDays.filter(inYear)) {
      const prev = byDate.get(d);
      byDate.set(d, [d, prev?.[1] ?? 0, v]);
    }
  }
  const cells = [...byDate.values()].sort((a, b) => a[0].localeCompare(b[0]));
  return {
    cells,
    maxBuy: Math.max(1, ...cells.map((c) => c[1])),
    maxSell: Math.max(1, ...cells.map((c) => c[2])),
  };
}

/** Opacity for a cell side: 0 when nothing traded, otherwise MIN_OPACITY..1 by share of the busiest day. */
export function shade(value: number, max: number): number {
  if (value <= 0 || max <= 0) return 0;
  return MIN_OPACITY + (1 - MIN_OPACITY) * Math.min(1, value / max);
}
