import { describe, expect, it } from 'vitest';
import { fxSplit, monthlyGrid, portfolioXirr, xirr } from '@/domain/perfExtras';
import { weeklyConcentration, weeklyPerformance, type PerfTrade } from '@/domain/performance';
import { perfAnalytics } from '@/domain/perfAnalytics';

describe('xirr', () => {
  it('is the plain annual rate for one flow in and one out a year apart', () => {
    expect(
      xirr([
        { date: '2024-01-01', amount: -1000 },
        { date: '2024-12-31', amount: 1100 },
      ]),
    ).toBeCloseTo(0.1, 6);
  });

  it('matches the textbook XIRR example (Excel docs)', () => {
    const r = xirr([
      { date: '2008-01-01', amount: -10000 },
      { date: '2008-03-01', amount: 2750 },
      { date: '2008-10-30', amount: 4250 },
      { date: '2009-02-15', amount: 3250 },
      { date: '2009-04-01', amount: 2750 },
    ]);
    expect(r).toBeCloseTo(0.373362535, 5);
  });

  it('handles a loss', () => {
    expect(
      xirr([
        { date: '2023-01-01', amount: -1000 },
        { date: '2024-01-01', amount: 800 },
      ]),
    ).toBeCloseTo(-0.2, 6);
  });

  it('is null with no sign change, a single flow, or under a year', () => {
    expect(xirr([{ date: '2023-01-01', amount: -1000 }])).toBeNull();
    expect(
      xirr([
        { date: '2023-01-01', amount: -1000 },
        { date: '2024-06-01', amount: -500 },
      ]),
    ).toBeNull();
    expect(
      xirr([
        { date: '2024-01-01', amount: -1000 },
        { date: '2024-06-01', amount: 1100 },
      ]),
    ).toBeNull();
  });

  it('ignores zero and non-finite flows', () => {
    expect(
      xirr([
        { date: '2024-01-01', amount: -1000 },
        { date: '2024-05-01', amount: 0 },
        { date: '2024-06-01', amount: Number.NaN },
        { date: '2024-12-31', amount: 1100 },
      ]),
    ).toBeCloseTo(0.1, 6);
  });
});

describe('portfolioXirr', () => {
  const trade = (date: string, type: PerfTrade['type'], flowTHB: number | null, flowUSD = 0): PerfTrade => ({
    date,
    symbol: 'A',
    type,
    units: 1,
    flowTHB,
    flowUSD,
    price: 1,
  });

  it('takes buys as money in, sales and the final value as money out', () => {
    const r = portfolioXirr([trade('2023-01-02', 'BUY', 1000), trade('2023-07-03', 'IN', 0)], {
      weeks: ['2023-01-02', '2024-01-08'],
      value: [1000, 1210],
      fx: [35, 35],
    });
    // 1000 → 1210 over 371 days.
    expect(r).toBeCloseTo(1.21 ** (365 / 371) - 1, 6);
  });

  it("uses the trade week's rate when a note had no THB", () => {
    // $100 bought at 33 (3,300 THB), not at the last week's 36.
    const r = portfolioXirr([trade('2023-01-04', 'BUY', null, 100)], {
      weeks: ['2023-01-02', '2024-01-08'],
      value: [3300, 3630],
      fx: [33, 36],
    });
    expect(r).toBeCloseTo(1.1 ** (365 / 369) - 1, 6);
  });

  it('dates the final value no earlier than the last trade', () => {
    const r = portfolioXirr([trade('2023-01-02', 'BUY', 1000), trade('2024-01-10', 'BUY', 0.0001)], {
      weeks: ['2023-01-02', '2024-01-08'],
      value: [1000, 1210],
      fx: [35, 35],
    });
    // The final value is dated 2024-01-10 (the later trade already counted in it): 1000 → 1210 over 373 days.
    expect(r).toBeCloseTo(1.21 ** (365 / 373) - 1, 4);
  });

  it('is null with no weeks', () => {
    expect(portfolioXirr([], { weeks: [], value: [], fx: [] })).toBeNull();
  });
});

describe('monthlyGrid', () => {
  it('chains weekly returns by the month of each Monday and skips weeks with nothing held', () => {
    const g = monthlyGrid({
      weeks: ['2024-01-01', '2024-01-08', '2024-01-29', '2024-02-05', '2025-03-03'],
      value: [0, 100, 110, 121, 121],
      weekReturns: [0, 0, 0.1, 0.1, 0],
    });
    expect(g.years).toEqual([2024, 2025]);
    // Week 1 (2024-01-08) started with nothing held: not a return.
    expect(g.values[0]![0]).toBeCloseTo(0.1, 12);
    expect(g.values[0]![1]).toBeCloseTo(0.1, 12);
    expect(g.values[0]![2]).toBeNull();
    expect(g.yearTotal[0]).toBeCloseTo(0.21, 12);
    expect(g.values[1]![2]).toBe(0);
    expect(g.yearTotal[1]).toBe(0);
  });

  it('leaves a year with nothing held as null', () => {
    const g = monthlyGrid({ weeks: ['2024-01-01'], value: [0], weekReturns: [0] });
    expect(g.yearTotal).toEqual([null]);
  });
});

describe('fxSplit', () => {
  it('splits a THB return into the USD price move and the baht move, adding up to the total', () => {
    // Week 1: price +10% in USD, baht weakens 35 → 36.
    const thb = 1.1 * (36 / 35) - 1;
    const s = fxSplit({
      weeks: ['2024-01-01', '2024-01-08'],
      value: [3500, 3500 * (1 + thb)],
      weekReturns: [0, thb],
      fx: [35, 36],
    });
    expect(s.periods).toEqual(['2024']);
    expect(s.total[0]).toBeCloseTo(thb, 12);
    expect(s.price[0]).toBeCloseTo(0.1, 12);
    expect(s.fx[0]! + s.price[0]!).toBeCloseTo(s.total[0]!, 12);
    expect(s.fx[0]).toBeGreaterThan(0);
  });

  it('treats a missing rate as no FX move', () => {
    const s = fxSplit({ weeks: ['2024-01-01', '2024-01-08'], value: [100, 110], weekReturns: [0, 0.1], fx: [0, 36] });
    expect(s.price[0]).toBeCloseTo(0.1, 12);
    expect(s.fx[0]).toBeCloseTo(0, 12);
  });

  it('is empty when nothing was ever held', () => {
    expect(fxSplit({ weeks: ['2024-01-01'], value: [0], weekReturns: [0], fx: [35] }).periods).toEqual([]);
  });

  it("keeps each year's USD/THB start and end rate, and chains the years into a since-start split", () => {
    // 2024: price +10%, baht 35 → 36. 2025: price −10%, baht 36 → 34.
    const y1 = 1.1 * (36 / 35) - 1;
    const y2 = 0.9 * (34 / 36) - 1;
    const s = fxSplit({
      weeks: ['2024-06-03', '2024-06-10', '2025-01-06'],
      value: [100, 100 * (1 + y1), 100 * (1 + y1) * (1 + y2)],
      weekReturns: [0, y1, y2],
      fx: [35, 36, 34],
    });
    expect(s.periods).toEqual(['2024', '2025']);
    expect(s.rateFrom).toEqual([35, 36]);
    expect(s.rateTo).toEqual([36, 34]);
    expect(s.cumulative.total).toBeCloseTo((1 + y1) * (1 + y2) - 1, 12);
    expect(s.cumulative.price).toBeCloseTo(1.1 * 0.9 - 1, 12);
    expect(s.cumulative.fx + s.cumulative.price).toBeCloseTo(s.cumulative.total, 12);
    expect(s.cumulative.rateFrom).toBe(35);
    expect(s.cumulative.rateTo).toBe(34);
  });

  it('splits by quarter, each with its own rates, and chains them to the same since-start split as the years', () => {
    // Q1 2024: price +10%, baht 35 → 36. Q3 2024: price +5%, baht 36 → 35.
    const q1 = 1.1 * (36 / 35) - 1;
    const q3 = 1.05 * (35 / 36) - 1;
    const r = {
      weeks: ['2024-01-01', '2024-03-25', '2024-07-01'],
      value: [100, 100 * (1 + q1), 100 * (1 + q1) * (1 + q3)],
      weekReturns: [0, q1, q3],
      fx: [35, 36, 35],
    };
    const q = fxSplit(r, 'quarter');
    expect(q.periods).toEqual(['2024-Q1', '2024-Q3']);
    expect(q.price[0]).toBeCloseTo(0.1, 12);
    expect(q.price[1]).toBeCloseTo(0.05, 12);
    expect([q.rateFrom, q.rateTo]).toEqual([
      [35, 36],
      [36, 35],
    ]);
    const y = fxSplit(r, 'year');
    expect(y.periods).toEqual(['2024']);
    expect(q.cumulative.total).toBeCloseTo(y.cumulative.total, 12);
    expect(q.cumulative.price).toBeCloseTo(y.cumulative.price, 12);
  });

  it('leaves a rate null when it is missing, and the since-start split zero when empty', () => {
    const s = fxSplit({ weeks: ['2024-01-01', '2024-01-08'], value: [100, 110], weekReturns: [0, 0.1], fx: [0, 0] });
    expect([s.rateFrom[0], s.rateTo[0]]).toEqual([null, null]);
    const e = fxSplit({ weeks: ['2024-01-01'], value: [0], weekReturns: [0], fx: [35] });
    expect(e.cumulative).toEqual({ total: 0, price: 0, fx: 0, rateFrom: null, rateTo: null });
  });
});

describe('weeklyConcentration', () => {
  it('weighs the largest one and five holdings over every ticker held', () => {
    const c = weeklyConcentration(
      new Map([
        ['A', [0, 50]],
        ['B', [0, 20]],
        ['C', [0, 10]],
        ['D', [0, 10]],
        ['E', [0, 5]],
        ['F', [0, 5]],
      ]),
      2,
    );
    expect(c.top1).toEqual([null, 0.5]);
    expect(c.top5[1]).toBeCloseTo(0.95, 12);
    expect(c.leader).toEqual([null, 'A']);
    expect(c.count).toEqual([0, 6]);
  });

  it('is computed by the weekly engine from every ticker, not the folded stack', () => {
    const trades: PerfTrade[] = ['A', 'B', 'C'].map((symbol, i) => ({
      date: '2024-01-01',
      symbol,
      type: 'BUY',
      units: 1,
      flowTHB: (i + 1) * 100,
      flowUSD: (i + 1) * 100,
      price: (i + 1) * 100,
    }));
    const r = weeklyPerformance({
      trades,
      splits: [],
      prices: new Map(),
      fx: new Map([['2024-01-01', 1]]),
      benchmarks: new Map(),
      until: '2024-01-08',
      top: 1,
    })!;
    expect(r.stack.map((s) => s.symbol)).toEqual(['C', '__other__']);
    expect(r.concentration.top1[1]).toBeCloseTo(0.5, 12);
    expect(r.concentration.leader[1]).toBe('C');
    expect(r.concentration.count[1]).toBe(3);
    const a = perfAnalytics({ trades, splits: [], result: r });
    expect(a.concentration).toBe(r.concentration);
    expect(a.monthly.years).toEqual([2024]);
    expect(a.xirr).toBeNull();
  });
});
