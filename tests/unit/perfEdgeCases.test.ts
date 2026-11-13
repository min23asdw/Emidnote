import { describe, expect, it } from 'vitest';
import { PERF_OTHER, weeklyPerformance, type PerfInput, type PerfTrade } from '@/domain/performance';

/*
 * Edge cases for the weekly performance maths, added after mutation testing. All numbers are hand-calculated;
 * USD/THB is 1 in most cases so that value = units × price and the arithmetic is readable.
 */

const series = (from: string, closes: (number | null)[]) => {
  const out = new Map<string, number>();
  closes.forEach((c, i) => {
    if (c === null) return;
    const d = new Date(`${from}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 7 * i);
    out.set(d.toISOString().slice(0, 10), c);
  });
  return out;
};
const W0 = '2025-01-06'; // Monday
const trade = (t: Partial<PerfTrade> & Pick<PerfTrade, 'date'>): PerfTrade => ({
  symbol: 'AAA',
  type: 'BUY',
  units: 10,
  flowTHB: 1000,
  flowUSD: 1000,
  price: 100,
  ...t,
});
const input = (over: Partial<PerfInput>): PerfInput => ({
  trades: [],
  splits: [],
  prices: new Map([['AAA', series(W0, [100, 110, 110])]]),
  fx: series(W0, [1, 1, 1]),
  benchmarks: new Map(),
  until: '2025-01-20',
  ...over,
});

describe('weekly return with money in (Modified Dietz)', () => {
  it('a second buy mid-week counts half in the base: (2200 − 1000 − 1000) / (1000 + 500) = 2/15', () => {
    const r = weeklyPerformance(
      input({ trades: [trade({ date: '2025-01-07' }), trade({ date: '2025-01-14', price: 100 })] }),
    )!;
    expect(r.value).toEqual([1000, 2200, 2200]);
    expect(r.invested).toEqual([1000, 2000, 2000]);
    expect(r.weekReturns[0]).toBe(0);
    expect(r.weekReturns[1]).toBeCloseTo(2 / 15, 12);
    expect(r.weekReturns[2]).toBeCloseTo(0, 12);
    expect(r.twr[2]).toBeCloseTo(2 / 15, 12);
  });

  it('returns chain by multiplication: +10% then +21% is +33.1%, not 31%', () => {
    const r = weeklyPerformance(
      input({
        trades: [trade({ date: '2025-01-07' })],
        prices: new Map([['AAA', series(W0, [100, 110, 133.1])]]),
      }),
    )!;
    expect(r.weekReturns[1]).toBeCloseTo(0.1, 12);
    expect(r.weekReturns[2]).toBeCloseTo(0.21, 12);
    expect(r.twr[2]).toBeCloseTo(0.331, 12);
  });
});

describe('money flows without a THB amount', () => {
  const own = trade({ date: '2025-01-07', units: 1, flowTHB: 3000, flowUSD: 100, price: 100 }); // own rate 30
  const noThb = trade({ date: '2025-01-08', units: 1, flowTHB: null, flowUSD: 1000, price: 100 });

  it("uses the week's market rate first (34), not the rate of the user's own earlier trade (30)", () => {
    const r = weeklyPerformance(input({ trades: [own, noThb], fx: series(W0, [34, 34, 34]) }))!;
    expect(r.invested[0]).toBe(3000 + 1000 * 34);
    expect(r.netFlow).toEqual({ AAA: 37000 });
  });

  it("falls back to the user's own rate (30) with no market rate series, for flows and for valuation", () => {
    const r = weeklyPerformance(input({ trades: [own, noThb], fx: null }))!;
    expect(r.invested[0]).toBe(3000 + 1000 * 30);
    expect(r.fx).toEqual([30, 30, 30]);
    expect(r.value[0]).toBe(2 * 100 * 30); // 2 units at the week-0 close 100
  });
});

describe('units moved without money (IN / OUT) and over-selling', () => {
  it('OUT removes units but not money; IN adds units but not money', () => {
    const r = weeklyPerformance(
      input({
        trades: [
          trade({ date: '2025-01-07' }),
          trade({ date: '2025-01-14', type: 'OUT', units: 4, flowTHB: null, flowUSD: 0 }),
          trade({ date: '2025-01-21', type: 'IN', units: 2, flowTHB: null, flowUSD: 0 }),
        ],
        until: '2025-01-20',
      }),
    )!;
    expect(r.value).toEqual([1000, 6 * 110, 8 * 110]); // week 3: 6 + 2 (IN, dated Tue 21 Jan = week of 20 Jan)
    expect(r.invested).toEqual([1000, 1000, 1000]);
  });

  it('an IN dated in the last week arrives in that week with no money', () => {
    const r = weeklyPerformance(
      input({
        trades: [trade({ date: '2025-01-07' }), trade({ date: '2025-01-21', type: 'IN', units: 2, flowTHB: null, flowUSD: 0 })],
        until: '2025-01-27',
        fx: series(W0, [1, 1, 1, 1]),
        prices: new Map([['AAA', series(W0, [100, 110, 110, 110])]]),
      }),
    )!;
    expect(r.value.at(-1)).toBe(12 * 110);
    expect(r.invested.at(-1)).toBe(1000);
  });

  it('selling more than held leaves zero units, never a negative value', () => {
    const r = weeklyPerformance(
      input({
        trades: [
          trade({ date: '2025-01-07', units: 5 }),
          trade({ date: '2025-01-14', type: 'SEL', units: 8, flowTHB: 880, flowUSD: 880, price: 110 }),
        ],
      }),
    )!;
    expect(r.value).toEqual([500, 0, 0]);
    expect(r.stack.every((s) => s.values.every((v) => v >= 0))).toBe(true);
  });
});

describe('splits on the day of a trade', () => {
  it('a split dated on the buy day is applied before the buy: 10 shares, not 20', () => {
    const r = weeklyPerformance(
      input({
        trades: [trade({ date: '2025-01-21' })],
        splits: [{ symbol: 'AAA', date: '2025-01-21', ratio: 2 }],
        until: '2025-01-20',
      }),
    )!;
    expect(r.weeks).toEqual(['2025-01-20']);
    expect(r.value).toEqual([10 * 110]); // week of 20 Jan carries 110 forward
  });
});

describe('price and rate series with holes', () => {
  it('weeks with a missing, zero, negative or NaN close carry the last good close forward', () => {
    const r = weeklyPerformance(
      input({
        trades: [trade({ date: '2025-01-07', price: 50, flowTHB: 500, flowUSD: 500 })],
        prices: new Map([['AAA', new Map([[W0, 100], ['2025-01-13', 0], ['2025-01-20', Number.NaN]])]]),
      }),
    )!;
    expect(r.value).toEqual([1000, 1000, 1000]); // 10 × 100 each week, not 0, NaN or the own price 50
    expect(r.ownPriceOnly).toEqual([]);
    expect(r.market.AAA).toEqual([100, 100, 100]);
  });

  it('a week missing from the series keeps the earlier market close rather than the own trade price', () => {
    const r = weeklyPerformance(
      input({
        trades: [trade({ date: '2025-01-07', price: 50 })],
        prices: new Map([['AAA', series(W0, [100, null, 120])]]),
      }),
    )!;
    expect(r.value).toEqual([1000, 1000, 1200]);
  });

  it('a benchmark has no return before the first week with a price and a rate', () => {
    // no rate in week 0 and no THB in the trade: nothing can be valued then
    const r = weeklyPerformance(
      input({
        trades: [trade({ date: '2025-01-07', flowTHB: null })],
        fx: series(W0, [null, 2, 2]),
        benchmarks: new Map([['QQQ', series(W0, [200, 220, 242])]]),
      }),
    )!;
    expect(r.fx).toEqual([0, 2, 2]);
    const q = r.benchmarks[0]!;
    expect(q.twr[0]).toBeNull();
    expect(q.twr[1]).toBe(0);
    expect(q.twr[2]).toBeCloseTo(242 / 220 - 1, 12);
    expect(q.shadow[0]).toBeNull();
  });
});

describe('benchmark shadow portfolio', () => {
  it('selling more baht than the shadow holds empties it instead of going short', () => {
    // week 0: 1,000 THB into QQQ at 100 = 10 units; week 1: 5,000 THB out would be −40 units → clamped to 0
    const r = weeklyPerformance(
      input({
        trades: [
          trade({ date: '2025-01-07' }),
          trade({ date: '2025-01-14', type: 'SEL', units: 10, flowTHB: 5000, flowUSD: 5000, price: 110 }),
        ],
        benchmarks: new Map([['QQQ', series(W0, [100, 100, 100])]]),
      }),
    )!;
    expect(r.benchmarks[0]!.shadow).toEqual([1000, 0, 0]);
  });
});

describe('stacked chart size', () => {
  it('shows the 8 largest holdings by name by default and folds the 9th into OTHER', () => {
    const symbols = Array.from({ length: 9 }, (_, i) => `S${i + 1}`);
    const r = weeklyPerformance(
      input({
        trades: symbols.map((symbol, i) =>
          trade({ date: '2025-01-07', symbol, units: 1, flowTHB: i + 1, flowUSD: i + 1, price: i + 1 }),
        ),
        prices: new Map(),
        until: '2025-01-06',
      }),
    )!;
    // each symbol is valued at its own price (1..9) × rate 1
    expect(r.stack.map((s) => s.symbol)).toEqual(['S9', 'S8', 'S7', 'S6', 'S5', 'S4', 'S3', 'S2', PERF_OTHER]);
    expect(r.stack.at(-1)!.values).toEqual([1]);
    expect(r.ownPriceOnly).toEqual([...symbols].sort());
  });
});
