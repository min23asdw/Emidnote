import { describe, expect, it } from 'vitest';
import { heatCells, shade } from '@/features/dashboard/widgets/heatmapCells';

const BUYS: [string, number][] = [
  ['2025-12-30', 900],
  ['2026-01-05', 100],
  ['2026-02-02', 400],
];
const SELLS: [string, number][] = [
  ['2026-02-02', 50],
  ['2026-03-01', 200],
];

describe('heatCells', () => {
  it('buy mode keeps only the year buys, sells zeroed', () => {
    const r = heatCells('buy', BUYS, SELLS, 2026);
    expect(r.cells).toEqual([
      ['2026-01-05', 100, 0],
      ['2026-02-02', 400, 0],
    ]);
    expect(r.maxBuy).toBe(400);
  });

  it('sell mode keeps only the year sells', () => {
    const r = heatCells('sell', BUYS, SELLS, 2026);
    expect(r.cells).toEqual([
      ['2026-02-02', 0, 50],
      ['2026-03-01', 0, 200],
    ]);
    expect(r.maxSell).toBe(200);
  });

  it('both mode merges a day that has a buy and a sell into one cell, sorted by date', () => {
    const r = heatCells('both', BUYS, SELLS, 2026);
    expect(r.cells).toEqual([
      ['2026-01-05', 100, 0],
      ['2026-02-02', 400, 50],
      ['2026-03-01', 0, 200],
    ]);
    expect([r.maxBuy, r.maxSell]).toEqual([400, 200]);
  });

  it('an empty year gives no cells and a safe max of 1', () => {
    expect(heatCells('both', BUYS, SELLS, 2020)).toEqual({ cells: [], maxBuy: 1, maxSell: 1 });
  });
});

describe('shade', () => {
  it('is 0 for an empty side and scales the rest into 0.25..1', () => {
    expect(shade(0, 100)).toBe(0);
    expect(shade(100, 100)).toBe(1);
    expect(shade(50, 100)).toBeCloseTo(0.625, 10);
    expect(shade(1, 100)).toBeGreaterThan(0.25);
  });
});
