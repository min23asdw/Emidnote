import { describe, expect, it } from 'vitest';
import { monthlyFlows, rollingReturns, sellOutcomes, sellSummary } from '@/domain/perfFlows';
import type { PerfTrade } from '@/domain/performance';

const t = (
  date: string,
  symbol: string,
  type: PerfTrade['type'],
  units: number,
  price: number,
  fx = 30,
): PerfTrade => ({
  date,
  symbol,
  type,
  units,
  flowTHB: type === 'BUY' || type === 'SEL' ? units * price * fx : null,
  flowUSD: type === 'BUY' || type === 'SEL' ? units * price : 0,
  price,
});
const weeksOf = (start: string, n: number) =>
  Array.from({ length: n }, (_, i) =>
    new Date(Date.parse(`${start}T00:00:00Z`) + i * 7 * 86_400_000).toISOString().slice(0, 10),
  );

describe('monthlyFlows', () => {
  const weeks = weeksOf('2024-01-01', 10); // Jan 1,8,15,22,29 · Feb 5,12,19,26 · Mar 4
  const r = { weeks, fx: weeks.map(() => 35), value: weeks.map((_, i) => 1000 + i) };
  const trades = [
    t('2024-01-02', 'A', 'BUY', 10, 10), // 3000 THB
    t('2024-01-10', 'A', 'BUY', 5, 10), // 1500
    t('2024-02-06', 'A', 'SEL', 4, 12), // 1440 out
    { ...t('2024-02-07', 'B', 'BUY', 1, 10), flowTHB: null, flowUSD: 10 }, // 10 × week fx 35
    t('2024-02-08', 'A', 'IN', 3, 10), // no money
  ];
  const f = monthlyFlows(trades, r);
  it('lists every month from the first week to the last', () => {
    expect(f.months).toEqual(['2024-01', '2024-02', '2024-03']);
  });
  it('sums money in positive and out negative, with USD × the week rate when THB is missing', () => {
    expect(f.inflow).toEqual([4500, 350, 0]);
    expect(f.outflow).toEqual([0, -1440, 0]);
  });
  it('takes the value of the last week in each month', () => {
    expect(f.value).toEqual([1004, 1008, 1009]);
  });
});

describe('rollingReturns', () => {
  const n = 60;
  const weeks = weeksOf('2023-01-02', n);
  const twr = weeks.map((_, i) => 0.01 * i);
  const bench = weeks.map((_, i) => (i < 5 ? null : 0.02 * i));
  const r = { weeks, value: weeks.map(() => 100), twr, benchmarks: [{ symbol: 'QQQ', twr: bench }] };
  const x = rollingReturns(r);
  it('is null for the first 52 weeks', () => {
    expect(x.portfolio.slice(0, 52).every((v) => v === null)).toBe(true);
    expect(x.portfolio[52]).not.toBeNull();
  });
  it('chains twr over 52 weeks', () => {
    expect(x.portfolio[55]).toBeCloseTo(1.55 / 1.03 - 1, 12);
    expect(x.benchmarks[0]!.symbol).toBe('QQQ');
    expect(x.benchmarks[0]!.values[59]).toBeCloseTo(2.18 / 1.14 - 1, 12);
  });
  it('is null where the benchmark has no data 52 weeks back', () => {
    expect(x.benchmarks[0]!.values[52]).toBeNull();
    expect(x.benchmarks[0]!.values[57]).not.toBeNull();
  });
  it('is null for the portfolio when nothing was held at the start of the window', () => {
    const y = rollingReturns({ ...r, value: weeks.map((_, i) => (i < 3 ? 0 : 100)) });
    expect(y.portfolio[53]).toBeNull();
    expect(y.portfolio[55]).not.toBeNull();
  });
});

describe('sellOutcomes (FIFO, today’s share terms)', () => {
  const fxr = { weeks: weeksOf('2024-01-01', 30), fx: weeksOf('2024-01-01', 30).map(() => 30) };

  it('a partial sale across two lots', () => {
    const o = sellOutcomes(
      [
        t('2024-01-01', 'A', 'BUY', 10, 10),
        t('2024-01-11', 'A', 'BUY', 10, 20),
        t('2024-01-31', 'A', 'SEL', 15, 24), // 10 @10 + 5 @20 = 200 cost; 360 back
      ],
      [],
      fxr,
    );
    expect(o).toHaveLength(1);
    expect(o[0]!.ret).toBeCloseTo(360 / 200 - 1, 12);
    // (10 × 30 days + 5 × 20 days) / 15
    expect(o[0]!.days).toBeCloseTo(400 / 15, 12);
    expect(o[0]!.amountTHB).toBeCloseTo(360 * 30, 9);
    // the rest of lot two is sold next, at its own cost
    const o2 = sellOutcomes(
      [
        t('2024-01-01', 'A', 'BUY', 10, 10),
        t('2024-01-11', 'A', 'BUY', 10, 20),
        t('2024-01-31', 'A', 'SEL', 15, 24),
        t('2024-02-10', 'A', 'SEL', 5, 10),
      ],
      [],
      fxr,
    );
    expect(o2[1]!.ret).toBeCloseTo(50 / 100 - 1, 12);
    expect(o2[1]!.days).toBeCloseTo(30, 12);
  });

  it('a sale after a split uses cost in today’s terms', () => {
    const o = sellOutcomes(
      [
        t('2024-01-01', 'A', 'BUY', 10, 100), // 20 shares at 50 after 2:1
        t('2024-03-01', 'A', 'SEL', 5, 60), // raw units post-split: 5 × 60 = 300; cost 5 × 50 = 250
      ],
      [{ symbol: 'A', date: '2024-02-01', ratio: 2 }],
      fxr,
    );
    expect(o[0]!.ret).toBeCloseTo(300 / 250 - 1, 12);
    expect(o[0]!.days).toBeCloseTo(60, 12);
  });

  it('IN adds a lot at its price, OUT removes units without a point', () => {
    const o = sellOutcomes(
      [
        t('2024-01-01', 'A', 'BUY', 10, 10),
        t('2024-01-05', 'A', 'OUT', 4, 0), // takes 4 of the first lot
        t('2024-01-06', 'A', 'IN', 2, 30), // reward shares at 30
        t('2024-01-31', 'A', 'SEL', 8, 20), // 6 @10 + 2 @30 = 120; 160 back
      ],
      [],
      fxr,
    );
    expect(o).toHaveLength(1);
    expect(o[0]!.ret).toBeCloseTo(160 / 120 - 1, 12);
    expect(o[0]!.days).toBeCloseTo((6 * 30 + 2 * 25) / 8, 12);
  });

  it('skips a sale with nothing to match', () => {
    expect(sellOutcomes([t('2024-01-31', 'A', 'SEL', 1, 10)], [], fxr)).toEqual([]);
  });
});

describe('sellSummary', () => {
  it('gives win rate and median days', () => {
    const s = sellSummary([
      { date: 'd', symbol: 'A', days: 10, ret: 0.1, amountTHB: 1, units: 1 },
      { date: 'd', symbol: 'A', days: 40, ret: -0.1, amountTHB: 1, units: 1 },
      { date: 'd', symbol: 'A', days: 20, ret: 0, amountTHB: 1, units: 1 },
    ]);
    expect(s).toEqual({ count: 3, winRate: 1 / 3, medianDays: 20 });
    expect(sellSummary([])).toEqual({ count: 0, winRate: null, medianDays: null });
  });
});
