import { describe, expect, it } from 'vitest';
import {
  averageWeights,
  chaseView,
  correlationView,
  effectiveN,
  pearson,
  riskReturnOf,
  riskReturnView,
  weeklyReturns,
} from '@/domain/perfRisk';
import type { TickerPath } from '@/domain/perfAnalytics';

const weeks = Array.from({ length: 60 }, (_, i) =>
  new Date(Date.UTC(2024, 0, 1) + i * 7 * 86_400_000).toISOString().slice(0, 10),
);
const grow = (f: (i: number) => number) => weeks.map((_, i) => f(i));
const path = (
  symbol: string,
  close: (number | null)[],
  trades: TickerPath['trades'] = [],
  heldNow = false,
): TickerPath => ({
  symbol,
  close,
  trades,
  heldNow,
  avgCost: close.map(() => null),
});

describe('weeklyReturns / pearson', () => {
  it('computes returns and skips gaps', () => {
    expect(weeklyReturns([100, 110, null, 121])).toEqual([null, expect.closeTo(0.1, 9), null, null]);
  });
  it('is 1 / -1 for identical / mirrored series and null under the overlap', () => {
    const a = Array.from({ length: 20 }, (_, i) => Math.sin(i));
    expect(pearson(a, a)).toBeCloseTo(1, 9);
    expect(
      pearson(
        a,
        a.map((x) => -x),
      ),
    ).toBeCloseTo(-1, 9);
    expect(pearson(a.slice(0, 11), a.slice(0, 11))).toBeNull();
    expect(
      pearson(
        a,
        a.map(() => 1),
      ),
    ).toBeNull();
  });
});

describe('effectiveN', () => {
  it('is N for uncorrelated equal holdings and 1 for perfectly correlated ones', () => {
    const w = [0.25, 0.25, 0.25, 0.25];
    const s = [0.2, 0.2, 0.2, 0.2];
    const id = w.map((_, i) => w.map((_, j) => (i === j ? 1 : 0)));
    const ones = w.map(() => w.map(() => 1));
    expect(effectiveN(w, s, id)).toBeCloseTo(4, 9);
    expect(effectiveN(w, s, ones)).toBeCloseTo(1, 9);
  });
  it('is null for a single holding', () => expect(effectiveN([1], [0.2], [[1]])).toBeNull());
});

describe('correlationView', () => {
  const a = grow((i) => 100 + Math.sin(i) * 10 + i);
  const b = a.map((x) => x * 2);
  const c = grow((i) => 100 + Math.cos(i * 1.7) * 10);
  it('ranks by weight, drops thin tickers and compares with 1/HHI', () => {
    const thin = weeks.map((_, i) => (i > 52 ? 50 + i : null));
    const v = correlationView([path('A', a), path('B', b), path('C', c), path('THIN', thin)], {
      A: 0.4,
      B: 0.3,
      C: 0.2,
      THIN: 0.1,
    });
    expect(v.symbols).toEqual(['A', 'B', 'C']);
    expect(v.matrix[0]![1]).toBeCloseTo(1, 6);
    const w = [0.4 / 0.9, 0.3 / 0.9, 0.2 / 0.9];
    expect(v.invHhi).toBeCloseTo(1 / w.reduce((s, x) => s + x * x, 0), 9);
    expect(v.effectiveN!).toBeLessThan(v.invHhi!);
    expect(v.effectiveN!).toBeGreaterThan(1);
  });
  it('blanks a pair with too little overlap', () => {
    const late = weeks.map((_, i) => (i >= 45 ? 100 + Math.sin(i) * 5 : null));
    const short = weeks.map((_, i) => (i >= 50 ? 100 + Math.cos(i) * 5 : null));
    const v = correlationView([path('L', late), path('S', short)], { L: 0.5, S: 0.5 });
    expect(v.symbols).toHaveLength(2);
    expect(v.matrix[0]![1]).toBeNull();
  });
  it('handles no data', () => {
    const v = correlationView([], {});
    expect(v.symbols).toEqual([]);
    expect(v.effectiveN).toBeNull();
  });
});

describe('averageWeights', () => {
  it('averages the share over held weeks and ignores OTHER', () => {
    const w = averageWeights({
      value: [100, 100],
      stack: [
        { symbol: 'A', values: [50, 100] },
        { symbol: 'B', values: [0, 0] },
        { symbol: '__other__', values: [50, 0] },
      ],
    });
    expect(w).toEqual({ A: 0.75 });
  });
  it('averages over every week the portfolio had value, so holdings that never overlap are not each 100%', () => {
    // AAPL held in the first two weeks only, MSFT in the last two only: each was half the period's money.
    const w = averageWeights({
      value: [100, 100, 100, 100],
      stack: [
        { symbol: 'AAPL', values: [100, 100, 0, 0] },
        { symbol: 'MSFT', values: [0, 0, 100, 100] },
      ],
    });
    expect(w).toEqual({ AAPL: 0.5, MSFT: 0.5 });
  });
});

describe('chaseView', () => {
  const close = grow((i) => (i < 10 ? 100 : i < 20 ? 100 - (i - 10) * 2 : 80 + (i - 20) * 4));
  const t = (i: number) => ({ date: weeks[i]!, type: 'BUY' as const, price: 1, amountTHB: 1000 });
  it('measures the 4 full weeks before the buy week (no look-ahead), bins at 5%, counts n', () => {
    const v = chaseView([path('A', close, [t(2), t(19), t(30), { ...t(30), type: 'SEL' }, t(1)])], weeks);
    expect(v.buys).toHaveLength(2); // weeks 1 and 2 lack 4 weeks of history; the sale is not a buy
    expect(v.buys[0]!.ret).toBeCloseTo(84 / 92 - 1, 9); // close[18] / close[14]
    expect(v.shareUp).toBeCloseTo(0.5, 9);
    expect(v.bins.reduce((s, b) => s + b.count, 0)).toBe(2);
    expect(v.bins.find((b) => b.from < -0.087 && b.to > -0.087)!.count).toBe(1);
    expect(v.bins.find((b) => b.from === 0)).toBeDefined(); // exact edges: the 0–5% bin is a rise
    expect(v.median).toBeCloseTo((84 / 92 - 1 + (close[29]! / close[25]! - 1)) / 2, 9);
  });
  it('clamps extremes into the end bins and is empty without buys', () => {
    const big = grow((i) => (i < 10 ? 100 : 300));
    const v = chaseView([path('A', big, [t(12)])], weeks);
    expect(v.bins.at(-1)!.count).toBe(1);
    const e = chaseView([], weeks);
    expect(e.buys).toEqual([]);
    expect(e.median).toBeNull();
    expect(e.shareUp).toBeNull();
  });
});

describe('riskReturnOf / riskReturnView', () => {
  it('annualises over the window and needs 26 weeks', () => {
    const lvl = grow((i) => 100 * 1.01 ** i);
    const m = riskReturnOf(lvl, 0, 52)!;
    expect(m.ret).toBeCloseTo((1.01 ** 52) ** (52.18 / 52) - 1, 9);
    expect(m.vol).toBeCloseTo(0, 9);
    expect(riskReturnOf(lvl, 0, 20)).toBeNull();
  });
  it('windows a sold ticker to its last sale and adds portfolio and QQQ', () => {
    const close = grow((i) => 100 + i + Math.sin(i) * 5);
    const buy = { date: weeks[0]!, type: 'BUY' as const, price: 1, amountTHB: 1 };
    const sell = { date: weeks[40]!, type: 'SEL' as const, price: 1, amountTHB: 1 };
    const twr = grow((i) => i * 0.005 + Math.sin(i) * 0.01);
    const out = riskReturnView(
      [path('A', close, [buy, sell]), path('NEW', close, [{ ...buy, date: weeks[55]! }])],
      {
        weeks,
        twr,
        benchmarks: [{ symbol: 'QQQ', twr, shadow: [] }],
        fx: weeks.map(() => 35),
      },
      { A: 0.3 },
    );
    const a = out.find((p) => p.symbol === 'A')!;
    expect(a.weeks).toBe(40);
    expect(a.weight).toBe(0.3);
    expect(out.find((p) => p.symbol === 'NEW')).toBeUndefined(); // 4 weeks: too short
    expect(out.map((p) => p.kind).sort()).toEqual(['bench', 'portfolio', 'ticker']);
  });
  it('a ticker still held (by its trades, even when folded into OTHER) runs to now', () => {
    const close = grow((i) => 100 + i + Math.sin(i) * 5);
    const buy = { date: weeks[0]!, type: 'BUY' as const, price: 1, amountTHB: 1 };
    const sell = { date: weeks[40]!, type: 'SEL' as const, price: 1, amountTHB: 1 };
    const out = riskReturnView(
      [path('A', close, [buy, sell], true)],
      {
        weeks,
        twr: grow(() => 0),
        benchmarks: [],
        fx: grow(() => 35),
      },
      {},
    );
    expect(out.find((p) => p.symbol === 'A')!.weeks).toBe(weeks.length - 1);
  });
  it('measures tickers in THB like the portfolio and QQQ', () => {
    const close = grow(() => 100);
    const fx = grow((i) => 30 * 1.005 ** i) as number[];
    const buy = { date: weeks[0]!, type: 'BUY' as const, price: 1, amountTHB: 1 };
    const out = riskReturnView(
      [path('FLAT', close, [buy], true)],
      { weeks, twr: grow(() => 0), benchmarks: [], fx },
      {},
    );
    // A flat USD price still earns the baht's move.
    expect(out.find((p) => p.symbol === 'FLAT')!.ret).toBeCloseTo(1.005 ** 52.18 - 1, 6);
  });
});
