import { describe, expect, it } from 'vitest';
import { changeFrom, dwellFor, DWELL_MS, MIN_DWELL_MS, sparkOf, valueAt } from '@/features/experimental/showcase';
import type { WeeklyRows } from '@/features/experimental/twelveData';

const rows = (n: number): WeeklyRows =>
  Array.from({ length: n }, (_, i) => [`2025-01-${String((i % 28) + 1).padStart(2, '0')}`, i + 1] as [string, number]);

describe('sparkOf', () => {
  it('keeps a short series as is', () => {
    expect(sparkOf(rows(5))).toEqual([1, 2, 3, 4, 5]);
  });

  it('thins a long series to the cap, keeping the first and last close', () => {
    const s = sparkOf(rows(500), 80);
    expect(s).toHaveLength(80);
    expect(s[0]).toBe(1);
    expect(s.at(-1)).toBe(500);
  });

  it('drops closes that cannot be drawn', () => {
    expect(
      sparkOf([
        ['2025-01-01', 0],
        ['2025-01-08', Number.NaN],
        ['2025-01-15', 3],
      ]),
    ).toEqual([3]);
  });
});

describe('dwellFor', () => {
  it('gives each of a minute batch 7.5 s', () => {
    expect(dwellFor(0)).toBe(DWELL_MS);
    expect(dwellFor(8)).toBe(DWELL_MS);
  });

  it('speeds up a long backlog, but not below the floor', () => {
    expect(dwellFor(16)).toBe(DWELL_MS / 2);
    expect(dwellFor(1000)).toBe(MIN_DWELL_MS);
  });
});

describe('valueAt / changeFrom', () => {
  it('interpolates between closes and clamps the ends', () => {
    expect(valueAt([10, 20], 0.5)).toBe(15);
    expect(valueAt([10, 20], 5)).toBe(20);
    expect(valueAt([10, 20], -1)).toBe(10);
    expect(valueAt([], 1)).toBe(0);
  });

  it('measures change from the first close', () => {
    expect(changeFrom([10, 20], 15)).toBeCloseTo(0.5);
    expect(changeFrom([], 15)).toBe(0);
  });
});
