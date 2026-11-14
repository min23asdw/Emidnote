import { describe, expect, it } from 'vitest';
import { chooseBulkFirsts } from '@/features/experimental/bulkPlan';
import type { BulkWant } from '@/features/experimental/massive';

/** A first fetch from `start` through this week. */
const first = (symbol: string, start: string, through = '2026-11-09'): BulkWant => ({ symbol, start, through });
const names = (ws: readonly BulkWant[]) => ws.map((w) => w.symbol).sort();

describe('chooseBulkFirsts', () => {
  it('many tickers bought this week: one grouped week beats a Twelve Data request each', () => {
    const firsts = Array.from({ length: 12 }, (_, i) => first(`T${i}`, '2026-11-09'));
    expect(chooseBulkFirsts([], firsts, 4)).toHaveLength(12);
  });

  it('a few tickers with long histories stay on Twelve Data', () => {
    const firsts = [first('A', '2025-12-01'), first('B', '2025-12-01'), first('C', '2025-12-08')];
    expect(chooseBulkFirsts([], firsts, 4)).toEqual([]);
  });

  it('only the recent ones move when old ones would cost many grouped weeks', () => {
    const recent = Array.from({ length: 10 }, (_, i) => first(`R${i}`, '2026-11-02'));
    const old = Array.from({ length: 10 }, (_, i) => first(`O${i}`, '2025-09-15'));
    expect(names(chooseBulkFirsts([], [...old, ...recent], 4))).toEqual(names(recent));
  });

  it('weeks already asked for by updates are free: a ticker inside them always moves', () => {
    const updates = [{ symbol: 'HELD', start: '2026-10-26', through: '2026-11-09' }];
    expect(names(chooseBulkFirsts(updates, [first('NEW', '2026-11-02')], 4))).toEqual(['NEW']);
  });

  it('nothing to choose from', () => {
    expect(chooseBulkFirsts([], [], 4)).toEqual([]);
  });
});
