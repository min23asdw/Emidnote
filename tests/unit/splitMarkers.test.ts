import { describe, expect, it } from 'vitest';
import type { StockSplit } from '@/domain/stockSplits';
import { splitMarkers } from '@/features/experimental/splitMarkers';

const split = (symbol: string, date: string, from: number, to: number): StockSplit => ({
  id: `${symbol}|${date}`,
  symbol,
  date,
  from,
  to,
  source: 'manual',
});
// Mondays.
const weeks = ['2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30'];

describe('splitMarkers', () => {
  it('puts a split on the Monday of the week that contains it', () => {
    const m = splitMarkers([split('SNDK', '2026-11-20', 1, 8)], ['SNDK'], weeks);
    expect(m).toHaveLength(1);
    expect(m[0]).toMatchObject({ week: '2026-11-16', text: 'SNDK 8:1', reverse: false });
  });

  it('keeps only the tickers the chart shows', () => {
    expect(splitMarkers([split('AAPL', '2026-11-20', 1, 4)], ['SNDK'], weeks)).toEqual([]);
  });

  it('drops splits outside the visible range', () => {
    const s = [split('SNDK', '2026-11-01', 1, 2), split('SNDK', '2026-12-07', 1, 2)];
    expect(splitMarkers(s, ['SNDK'], weeks)).toEqual([]);
  });

  it('includes the last week through its Sunday', () => {
    expect(splitMarkers([split('SNDK', '2026-12-06', 1, 2)], ['SNDK'], weeks)[0]?.week).toBe('2026-11-30');
  });

  it('flags a reverse split and handles empty weeks', () => {
    expect(splitMarkers([split('X', '2026-11-10', 60, 1)], ['X'], weeks)[0]?.reverse).toBe(true);
    expect(splitMarkers([split('X', '2026-11-10', 60, 1)], ['X'], [])).toEqual([]);
  });
});
