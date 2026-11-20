import { describe, expect, it } from 'vitest';
import { buildUnrealizedDigest, upSegments } from '@/features/dashboard/unrealizedDigest';

const h = (symbol: string, value: number, cost: number, returnPct: number | null = null) => ({
  symbol,
  value,
  cost,
  returnPct,
});

describe('buildUnrealizedDigest', () => {
  it('is empty with nothing held', () => {
    const d = buildUnrealizedDigest([]);
    expect(d).toEqual({ up: 0, down: 0, gainers: [], losers: [] });
  });

  it('counts tickers at a gain and at a loss; flat ones count as neither', () => {
    const d = buildUnrealizedDigest([h('A', 110, 100), h('B', 90, 100), h('C', 100, 100), h('D', 130, 100)]);
    expect(d.up).toBe(2);
    expect(d.down).toBe(1);
  });

  it('lists the top 3 gainers and the top 2 losers by amount', () => {
    const d = buildUnrealizedDigest([
      h('A', 110, 100, 0.1),
      h('B', 150, 100, 0.5),
      h('C', 105, 100),
      h('D', 120, 100),
      h('E', 80, 100, -0.2),
      h('F', 95, 100),
      h('G', 60, 100),
    ]);
    expect(d.gainers.map((g) => g.symbol)).toEqual(['B', 'D', 'A']);
    expect(d.gainers[0]).toEqual({ symbol: 'B', gain: 50, returnPct: 0.5 });
    expect(d.losers.map((g) => g.symbol)).toEqual(['G', 'E']);
    expect(d.losers[1]).toEqual({ symbol: 'E', gain: -20, returnPct: -0.2 });
  });

  it('puts nothing in losers when every ticker is at a gain', () => {
    const d = buildUnrealizedDigest([h('A', 110, 100), h('B', 120, 100)]);
    expect(d.losers).toEqual([]);
    expect(d.gainers).toHaveLength(2);
  });
});

describe('upSegments', () => {
  it('rounds the share of tickers at a gain to 10 blocks', () => {
    expect(upSegments(7, 3)).toBe(7);
    expect(upSegments(2, 1)).toBe(7);
    expect(upSegments(0, 0)).toBe(0);
    expect(upSegments(4, 0)).toBe(10);
    expect(upSegments(0, 4)).toBe(0);
  });

  it('keeps at least one block for each side that has a ticker', () => {
    expect(upSegments(30, 1)).toBe(9);
    expect(upSegments(1, 30)).toBe(1);
  });
});
