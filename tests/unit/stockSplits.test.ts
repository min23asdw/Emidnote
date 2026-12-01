import { describe, expect, it } from 'vitest';
import {
  indexBySymbol,
  isReverse,
  mergeSplits,
  splitsInEffect,
  ratioLabel,
  splitAdjustment,
  splitId,
  type StockSplit,
} from '@/domain/stockSplits';

const sndk: StockSplit = {
  id: 'SNDK|2026-11-20|1:8',
  symbol: 'SNDK',
  date: '2026-11-20',
  from: 1,
  to: 8,
  source: 'massive',
};

describe('splitAdjustment', () => {
  it('divides the price and multiplies the units by a split after the trade', () => {
    const a = splitAdjustment([sndk], '2026-03-02', '526', '0.5');
    expect(a?.price).toBe('65.75');
    expect(a?.units).toBe('4');
    expect(a?.splits).toEqual([sndk]);
  });

  it('ignores a split on or before the trade day (that day already trades split-adjusted)', () => {
    expect(splitAdjustment([sndk], '2026-11-20', '90', '1')).toBeNull();
    expect(splitAdjustment([sndk], '2026-12-01', '90', '1')).toBeNull();
  });

  it('chains a forward and a reverse split', () => {
    const rev: StockSplit = { id: 'x', symbol: 'SNDK', date: '2026-12-10', from: 4, to: 1, source: 'manual' };
    const a = splitAdjustment([sndk, rev], '2026-01-05', '100', '1');
    // ×8 then ÷4: net ×2
    expect(a?.price).toBe('50');
    expect(a?.units).toBe('2');
  });

  it('returns null with no splits, a net factor of one, or an unreadable price', () => {
    expect(splitAdjustment(undefined, '2026-01-05', '1', '1')).toBeNull();
    const back: StockSplit = { id: 'y', symbol: 'SNDK', date: '2026-12-10', from: 8, to: 1, source: 'manual' };
    expect(splitAdjustment([sndk, back], '2026-01-05', '1', '1')).toBeNull();
    expect(splitAdjustment([sndk], '2026-01-05', '', '1')).toBeNull();
  });
});

describe('mergeSplits', () => {
  it('lets a manual entry replace a fetched one for the same symbol and day, and sorts by date', () => {
    const manual: StockSplit = { ...sndk, id: 'm', from: 1, to: 10, source: 'manual' };
    const older: StockSplit = { id: 'o', symbol: 'AAA', date: '2025-01-02', from: 1, to: 2, source: 'massive' };
    expect(mergeSplits([manual], [sndk, older])).toEqual([older, manual]);
  });

  it('keeps one row when the fetched list repeats a split', () => {
    expect(mergeSplits([], [sndk, { ...sndk }])).toEqual([sndk]);
  });
});

describe('splitsInEffect', () => {
  it('drops splits that have not taken effect yet', () => {
    const soon: StockSplit = { ...sndk, id: 'z', symbol: 'CAN', date: '2026-12-04' };
    expect(splitsInEffect([sndk, soon], '2026-12-01')).toEqual([sndk]);
    expect(splitsInEffect([sndk, soon], '2026-12-04')).toEqual([sndk, soon]);
  });
});

describe('helpers', () => {
  it('labels forward and reverse ratios as new:old', () => {
    expect(ratioLabel(sndk)).toBe('8:1');
    expect(ratioLabel({ from: 60, to: 1 })).toBe('1:60');
    expect(isReverse({ from: 60, to: 1 })).toBe(true);
    expect(isReverse(sndk)).toBe(false);
  });

  it('builds a stable id and indexes by symbol', () => {
    expect(splitId(sndk)).toBe('SNDK|2026-11-20|1:8');
    expect(indexBySymbol([sndk]).get('SNDK')).toEqual([sndk]);
    expect(indexBySymbol([sndk]).get('AAPL')).toBeUndefined();
  });
});
