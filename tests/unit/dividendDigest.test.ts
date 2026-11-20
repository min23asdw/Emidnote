import { describe, expect, it } from 'vitest';
import { buildDividendDigest } from '@/features/dashboard/dividendDigest';

const months = (from: number, n: number, year = 2025) =>
  Array.from({ length: n }, (_, i) => {
    const m = from + i - 1;
    return `${year + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}`;
  });

describe('buildDividendDigest', () => {
  it('is empty without dividends', () => {
    const d = buildDividendDigest({ months: [], net: [] });
    expect(d.recent).toEqual([]);
    expect(d.byYear).toEqual([]);
    expect(d.monthlyAvg).toBeNull();
    expect(d.best).toBeNull();
  });

  it('keeps the last 12 months and averages over them', () => {
    const ms = months(1, 15); // 2025-01 .. 2026-03
    const net = ms.map((_, i) => i + 1); // 1..15
    const d = buildDividendDigest({ months: ms, net });
    expect(d.recent).toHaveLength(12);
    expect(d.recent[0]).toEqual({ month: '2025-04', net: 4 });
    expect(d.recent.at(-1)).toEqual({ month: '2026-03', net: 15 });
    expect(d.monthlyAvg).toBeCloseTo(((4 + 15) * 6) / 12);
    expect(d.best).toEqual({ month: '2026-03', net: 15 });
  });

  it('sums each calendar year, newest first, at most three', () => {
    const ms = ['2022-06', ...months(1, 12, 2023), ...months(1, 12, 2024), '2025-01', '2025-02'];
    const net = ms.map(() => 10);
    const d = buildDividendDigest({ months: ms, net });
    expect(d.byYear).toEqual([
      { year: '2025', net: 20 },
      { year: '2024', net: 120 },
      { year: '2023', net: 120 },
    ]);
  });

  it('has no best month when every month is zero', () => {
    const d = buildDividendDigest({ months: ['2026-01', '2026-02'], net: [0, 0] });
    expect(d.best).toBeNull();
    expect(d.monthlyAvg).toBe(0);
  });
});
