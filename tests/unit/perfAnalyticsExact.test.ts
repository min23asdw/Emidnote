import { describe, expect, it } from 'vitest';
import { perfAnalytics } from '@/domain/perfAnalytics';
import type { PerfResult, PerfTrade } from '@/domain/performance';

/*
 * perfAnalytics on hand-built PerfResults, so every expected number follows from a few lines of arithmetic
 * (added after mutation testing: the main suite only checked ratios and "not null").
 */

const mondays = (n: number, from = '2025-01-06') =>
  Array.from({ length: n }, (_, i) =>
    new Date(Date.parse(`${from}T00:00:00Z`) + i * 7 * 86_400_000).toISOString().slice(0, 10),
  );

/** Cumulative returns (1 + c = Π(1 + r)) from weekly returns, first week 0. */
const cumulative = (returns: readonly number[]) => {
  const out = [0];
  for (const r of returns) out.push((1 + out.at(-1)!) * (1 + r) - 1);
  return out;
};

const result = (over: Partial<PerfResult> & Pick<PerfResult, 'weeks' | 'twr'>): PerfResult => ({
  value: over.weeks.map(() => 1000),
  invested: over.weeks.map(() => 1000),
  benchmarks: [],
  stack: [],
  ownPriceOnly: [],
  weekReturns: over.weeks.map(() => 0),
  fx: over.weeks.map(() => 1),
  market: {},
  netFlow: {},
  gainBySymbol: {},
  heldNow: [],
  concentration: { top1: [], top5: [], leader: [], count: [] },
  ...over,
});
const portfolio = (r: PerfResult, a = perfAnalytics({ trades: [], splits: [], result: r })) =>
  a.risk.find((x) => x.symbol === 'PORTFOLIO')!;

describe('drawdown', () => {
  it('peak-to-trough from the running peak, and the week of the deepest one', () => {
    // 1 + twr: 1, 1.2, 1.1, 1.32, 1.056 → drawdowns 0, 0, 1.1/1.2 − 1, 0, 1.056/1.32 − 1 = −0.2
    const weeks = mondays(5);
    const r = result({ weeks, twr: [0, 0.2, 0.1, 0.32, 0.056] });
    const a = perfAnalytics({ trades: [], splits: [], result: r });
    const dd = a.drawdown.find((d) => d.symbol === 'PORTFOLIO')!.values;
    expect(dd[0]).toBe(0);
    expect(dd[2]).toBeCloseTo(1.1 / 1.2 - 1, 12);
    expect(dd[3]).toBe(0);
    expect(dd[4]).toBeCloseTo(-0.2, 12);
    const p = portfolio(r, a);
    expect(p.maxDrawdown).toBeCloseTo(-0.2, 12);
    expect(p.maxDrawdownWeek).toBe(weeks[4]);
    expect(p.twr).toBeCloseTo(0.056, 12);
  });

  it('two equally deep drawdowns report the first one', () => {
    const weeks = mondays(5);
    const r = result({ weeks, twr: [0, 0.5, 0.2, 0.5, 0.2] }); // 1.2/1.5 − 1 = −0.2 twice
    expect(portfolio(r).maxDrawdownWeek).toBe(weeks[2]);
  });

  it('a series that never falls has drawdown 0 and no week', () => {
    const r = result({ weeks: mondays(3), twr: [0, 0.1, 0.2] });
    expect(portfolio(r)).toMatchObject({ maxDrawdown: 0, maxDrawdownWeek: null });
  });
});

describe('CAGR needs at least a year of weeks', () => {
  // 1% a week; a year is 52.18 weeks
  const grow = (n: number) => cumulative(Array(n - 1).fill(0.01));

  it('53 weeks span 52 intervals = 0.9966 years: no annual rate', () => {
    expect(portfolio(result({ weeks: mondays(53), twr: grow(53) })).cagr).toBeNull();
  });

  it('54 weeks span 53 intervals = 1.0157 years: (1.01^53)^(1/1.0157) − 1 = 1.01^52.18 − 1', () => {
    const c = portfolio(result({ weeks: mondays(54), twr: grow(54) })).cagr!;
    expect(c).toBeCloseTo(1.01 ** 52.18 - 1, 10);
  });
});

describe('volatility', () => {
  // alternating +1% / −1%: mean ≈ 0, sample variance Σ(r − mean)² / (n − 1)
  const alt = (n: number) => Array.from({ length: n }, (_, i) => (i % 2 ? -0.01 : 0.01));
  const vol = (returns: number[]) => {
    const r = result({ weeks: mondays(returns.length + 1), twr: cumulative(returns) });
    return portfolio(r).volatility;
  };

  it('needs 8 weekly returns: 7 is too few', () => {
    expect(vol(alt(7))).toBeNull();
  });

  it('8 returns: sample sd × √52.18 (n − 1 in the divisor, annualised)', () => {
    // each |r − mean| = 0.01 (mean 0 up to 1e-4 compounding drift is ignored in the 1e-6 tolerance): sd = √(8 × 1e-4 / 7)
    const expected = Math.sqrt((8 * 1e-4) / 7) * Math.sqrt(52.18);
    expect(vol(alt(8))).toBeCloseTo(expected, 3);
    // exact: take the returns the series really implies
    const rets = [0.01, -0.01, 0.01, -0.01, 0.01, -0.01, 0.01, -0.01];
    const twr = cumulative(rets);
    const implied = twr.slice(1).map((c, i) => (1 + c) / (1 + twr[i]!) - 1);
    const m = implied.reduce((s, x) => s + x, 0) / implied.length;
    const sd = Math.sqrt(implied.reduce((s, x) => s + (x - m) ** 2, 0) / (implied.length - 1));
    expect(vol(rets)).toBeCloseTo(sd * Math.sqrt(52.18), 12);
  });
});

describe('beta, alpha and R² against QQQ', () => {
  /** QQQ weekly returns q; the portfolio returns 2q + 0.001. */
  const build = (n: number) => {
    const q = Array.from(
      { length: n - 1 },
      (_, i) => [0.02, -0.01, 0.03, -0.02, 0.015, -0.005, 0.01, -0.015, 0.025][i % 9]!,
    );
    const p = q.map((x) => 2 * x + 0.001);
    const weeks = mondays(n);
    return result({
      weeks,
      twr: cumulative(p),
      weekReturns: [0, ...p],
      benchmarks: [{ symbol: 'QQQ', twr: cumulative(q), shadow: weeks.map(() => 1000) }],
    });
  };

  it('beta 2, alpha 0.001 per week, R² 1', () => {
    const a = perfAnalytics({ trades: [], splits: [], result: build(9) });
    expect(a.beta.beta).toBeCloseTo(2, 9);
    expect(a.beta.alpha).toBeCloseTo(0.001, 9);
    expect(a.beta.r2).toBeCloseTo(1, 9);
    expect(a.beta.points).toHaveLength(8);
    expect(a.beta.points[0]![0]).toBeCloseTo(0.02, 12);
    expect(a.beta.points[0]![1]).toBeCloseTo(0.041, 12);
  });

  it('fewer than 8 weekly pairs is not enough to fit a line', () => {
    const a = perfAnalytics({ trades: [], splits: [], result: build(8) }); // 7 pairs
    expect(a.beta).toMatchObject({ beta: null, alpha: null, r2: null });
    expect(portfolio(build(8), a).beta).toBeNull();
  });
});

describe('calendar-year returns', () => {
  it('a year runs from the last week of the year before: (1.44 / 1.2) − 1 = 20% for 2025', () => {
    const weeks = ['2024-12-16', '2024-12-23', '2024-12-30', '2025-01-06', '2025-01-13'];
    const r = result({ weeks, twr: [0, 0.1, 0.2, 0.32, 0.44] });
    const y = perfAnalytics({ trades: [], splits: [], result: r }).yearly;
    expect(y.years).toEqual([2024, 2025]);
    const v = y.series.find((s) => s.symbol === 'PORTFOLIO')!.values;
    expect(v[0]).toBeCloseTo(0.2, 12); // first year: from the first week (1.2 / 1)
    expect(v[1]).toBeCloseTo(1.44 / 1.2 - 1, 12);
  });
});

describe('contribution, hindsight and buy timing, exact', () => {
  const weeks = mondays(15);
  const trade = (t: Partial<PerfTrade> & Pick<PerfTrade, 'date' | 'type'>): PerfTrade => ({
    symbol: 'AAA',
    units: 10,
    flowTHB: 1000,
    flowUSD: 1000 / 30,
    price: 100 / 30,
    ...t,
  });

  it('gain = value now + money out − money in; a ticker sold earlier is valued by its own sales', () => {
    // BUY 10 for 1,000 THB; SEL 4 for 600 THB; 6 left at $50 × 30 = 9,000... use market 20 USD × rate 30 = 600/share
    const trades = [
      trade({ date: '2025-01-07', type: 'BUY' }),
      trade({ date: '2025-01-14', type: 'SEL', units: 4, flowTHB: 600 }),
    ];
    const r = result({
      weeks,
      twr: weeks.map(() => 0),
      fx: weeks.map(() => 30),
      market: { AAA: weeks.map(() => 20) },
      // AAA is in the stack at the last week: 6 × 20 × 30 = 3,600
      stack: [{ symbol: 'AAA', values: weeks.map(() => 3600) }],
      netFlow: { AAA: 1000 - 600 },
    });
    const a = perfAnalytics({ trades, splits: [], result: r });
    expect(a.contribution).toEqual([{ symbol: 'AAA', gain: 3600 - 400 }]); // 3,200: worth 3,600 now, 400 still put in
    // hindsight: the 4 sold shares would be worth 4 × 20 × 30 = 2,400 against 600 received
    expect(a.hindsight).toEqual([{ symbol: 'AAA', proceeds: 600, worthNow: 2400 }]);
  });

  it('a ticker folded out of the stack is valued directly from its units; unknown price is left out', () => {
    const trades = [
      trade({ date: '2025-01-07', type: 'SEL', symbol: 'DDD', units: 1, flowTHB: 100 }), // listed first, gains least
      trade({ date: '2025-01-07', type: 'BUY', symbol: 'BBB', units: 5, flowTHB: 500 }),
      trade({ date: '2025-01-07', type: 'BUY', symbol: 'CCC', units: 5, flowTHB: 700 }),
    ];
    const r = result({
      weeks,
      twr: weeks.map(() => 0),
      fx: weeks.map(() => 30),
      market: { BBB: weeks.map(() => 10), CCC: weeks.map(() => null) },
      netFlow: { BBB: 500, CCC: 700, DDD: -100 },
    });
    const a = perfAnalytics({ trades, splits: [], result: r });
    // BBB: 5 × 10 × 30 = 1,500 − 500 = 1,000; CCC has no price: left out; DDD: sold, nothing held: 0 − (−100) = +100
    expect(a.contribution).toEqual([
      { symbol: 'BBB', gain: 1000 },
      { symbol: 'DDD', gain: 100 },
    ]);
  });

  it('hindsight lists the sale that would have gained most from holding first', () => {
    const trades = [
      trade({ date: '2025-01-07', type: 'SEL', symbol: 'LOW', units: 1, flowTHB: 100 }),
      trade({ date: '2025-01-07', type: 'SEL', symbol: 'HIGH', units: 1, flowTHB: 100 }),
    ];
    const r = result({
      weeks,
      twr: weeks.map(() => 0),
      fx: weeks.map(() => 1),
      market: { LOW: weeks.map(() => 101), HIGH: weeks.map(() => 500) },
    });
    const a = perfAnalytics({ trades, splits: [], result: r });
    expect(a.hindsight.map((h) => [h.symbol, h.worthNow - h.proceeds])).toEqual([
      ['HIGH', 400],
      ['LOW', 1],
    ]);
  });

  it('buy timing: the ticker return over the next 13 weeks, with the split and the rate move taken out of QQQ', () => {
    // BUY in week 0 at 100; 13 weeks later the raw close is 60 after a 2:1 split → (60 × 2) / 100 − 1 = +20%.
    // QQQ in THB: week 0 cum 0, week 13 cum 0.32 with the rate 30 → 33: QQQ in USD = 1.32 / 1.1 − 1 = +20%.
    const trades = [trade({ date: '2025-01-07', type: 'BUY', price: 100, flowTHB: 3000 })];
    const market = weeks.map((_, i) => (i < 9 ? 100 : 60));
    const qqqTwr = weeks.map((_, i) => (i === 0 ? 0 : i === 13 ? 0.32 : 0.1));
    const r = result({
      weeks,
      twr: weeks.map(() => 0),
      fx: weeks.map((_, i) => (i === 13 ? 33 : 30)),
      market: { AAA: market },
      benchmarks: [{ symbol: 'QQQ', twr: qqqTwr, shadow: weeks.map(() => 1) }],
    });
    // split dated 2025-03-10 (week 9 = 2025-03-10); fridayOf(week 0..8) < split → counted for weeks 0..8
    const splits = [{ symbol: 'AAA', date: '2025-03-10', ratio: 2 }];
    const [t] = perfAnalytics({ trades, splits, result: r }).timing;
    expect(t).toMatchObject({ symbol: 'AAA', date: '2025-01-07', amountTHB: 3000 });
    expect(t!.ret).toBeCloseTo(0.2, 12);
    expect(t!.bench).toBeCloseTo(0.2, 12);
  });

  it('a buy in the last 13 weeks has no "next quarter" yet; exactly 13 weeks before the end still counts', () => {
    const r = result({
      weeks,
      twr: weeks.map(() => 0),
      market: { AAA: weeks.map(() => 100) },
    });
    // weeks has 15 entries: index 1 + 13 = 14 = last → allowed; index 2 + 13 = 15 > last → not allowed
    const ok = trade({ date: '2025-01-14', type: 'BUY' }); // week index 1
    const tooLate = trade({ date: '2025-01-21', type: 'BUY' }); // week index 2
    const t = perfAnalytics({ trades: [ok, tooLate], splits: [], result: r }).timing;
    expect(t.map((x) => x.date)).toEqual(['2025-01-14']);
  });
});
