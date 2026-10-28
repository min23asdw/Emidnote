import { describe, expect, it } from 'vitest';
import { mondayOf, PERF_OTHER, weeklyPerformance, type PerfInput } from '@/domain/performance';

const series = (from: string, closes: number[]) => {
  const out = new Map<string, number>();
  closes.forEach((c, i) => {
    const d = new Date(`${from}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 7 * i);
    out.set(d.toISOString().slice(0, 10), c);
  });
  return out;
};
const W0 = '2025-01-06';
const buy = {
  date: '2025-01-07',
  symbol: 'AAPL',
  type: 'BUY' as const,
  units: 10,
  flowTHB: 34000,
  flowUSD: 1000,
  price: 100,
};
const base: PerfInput = {
  trades: [buy],
  splits: [],
  prices: new Map([['AAPL', series(W0, [100, 110, 121])]]),
  fx: series(W0, [34, 34, 34]),
  benchmarks: new Map([['QQQ', series(W0, [200, 220, 220])]]),
  until: '2025-01-20',
};

describe('weekly performance (Experimental network page)', () => {
  it('weeks start on Monday', () => {
    expect(mondayOf('2025-01-07')).toBe('2025-01-06');
    expect(mondayOf('2025-01-12')).toBe('2025-01-06');
    expect(mondayOf('2025-01-13')).toBe('2025-01-13');
  });

  it('values holdings weekly in THB and chains time-weighted returns', () => {
    const r = weeklyPerformance(base)!;
    expect(r.weeks).toEqual(['2025-01-06', '2025-01-13', '2025-01-20']);
    expect(r.value).toEqual([34000, 37400, 41140].map((v) => expect.closeTo(v, 6)));
    expect(r.invested).toEqual([34000, 34000, 34000]);
    expect(r.twr.map((x) => +x.toFixed(6))).toEqual([0, 0.1, 0.21]);
  });

  it('puts the same THB flows into each benchmark (shadow portfolio) and tracks its price return', () => {
    const q = weeklyPerformance(base)!.benchmarks[0]!;
    expect(q.symbol).toBe('QQQ');
    expect(q.twr.map((x) => +x!.toFixed(6))).toEqual([0, 0.1, 0.1]);
    expect(q.shadow.map((x) => +x!.toFixed(6))).toEqual([34000, 37400, 37400]);
  });

  it('a sale takes money out without counting as a loss, and the shadow sells the same baht', () => {
    const sell = {
      date: '2025-01-21',
      symbol: 'AAPL',
      type: 'SEL' as const,
      units: 5,
      flowTHB: 20570,
      flowUSD: 605,
      price: 121,
    };
    const r = weeklyPerformance({ ...base, trades: [buy, sell] })!;
    expect(r.value[2]).toBeCloseTo(20570, 6);
    expect(r.invested[2]).toBeCloseTo(34000 - 20570, 6);
    // Money out counts at the week's end: (20570 + 20570) / 37400 − 1 = +10%, the price move, not a loss.
    expect(r.twr[2]).toBeCloseTo(0.21, 6);
    expect(r.benchmarks[0]!.shadow[2]).toBeCloseTo(37400 - 20570, 6);
  });

  it('applies splits to units, so raw (unadjusted) prices keep the value continuous', () => {
    const r = weeklyPerformance({
      ...base,
      splits: [{ symbol: 'AAPL', date: '2025-01-20', ratio: 2 }],
      prices: new Map([['AAPL', series(W0, [100, 110, 60.5])]]),
    })!;
    expect(r.value[2]).toBeCloseTo(41140, 6);
  });

  it('a split mid-week applies to the shares bought earlier that week', () => {
    const early = { ...buy, date: '2025-01-21', flowTHB: 37400, flowUSD: 1100, price: 110 };
    const r = weeklyPerformance({
      ...base,
      trades: [early],
      splits: [{ symbol: 'AAPL', date: '2025-01-23', ratio: 2 }],
      prices: new Map([['AAPL', series(W0, [100, 110, 60.5])]]),
      until: '2025-01-20',
    })!;
    expect(r.value.at(-1)).toBeCloseTo(20 * 60.5 * 34, 6);
  });

  it('selling nearly everything does not inflate the week (no shrinking Dietz base)', () => {
    const sellAll = {
      date: '2025-01-14',
      symbol: 'AAPL',
      type: 'SEL' as const,
      units: 10,
      flowTHB: 37400,
      flowUSD: 1100,
      price: 110,
    };
    const r = weeklyPerformance({ ...base, trades: [buy, sellAll] })!;
    expect(r.twr[1]).toBeCloseTo(0.1, 6);
    expect(r.twr[2]).toBeCloseTo(0.1, 6);
  });

  it('values a ticker without a market series at its own last trade price, and says so', () => {
    const r = weeklyPerformance({ ...base, prices: new Map() })!;
    expect(r.value).toEqual([34000, 34000, 34000].map((v) => expect.closeTo(v, 6)));
    expect(r.ownPriceOnly).toEqual(['AAPL']);
  });

  it('stacks the largest holdings by name and folds the rest (and sold ones) into OTHER', () => {
    const other = { ...buy, symbol: 'MSFT', units: 1, flowTHB: 3400, flowUSD: 100 };
    const r = weeklyPerformance({ ...base, trades: [buy, other], top: 1 })!;
    expect(r.stack.map((s) => s.symbol)).toEqual(['AAPL', PERF_OTHER]);
    const sum = r.weeks.map((_, i) => r.stack.reduce((s, x) => s + x.values[i]!, 0));
    expect(sum.map((v, i) => v - r.value[i]!).every((d) => Math.abs(d) < 1e-6)).toBe(true);
  });

  it('returns null without trades', () => {
    expect(weeklyPerformance({ ...base, trades: [] })).toBeNull();
  });
});
