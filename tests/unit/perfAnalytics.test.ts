import { describe, expect, it } from 'vitest';
import { perfAnalytics, TIMING_WEEKS } from '@/domain/perfAnalytics';
import { weeklyPerformance, type PerfTrade } from '@/domain/performance';

const series = (from: string, closes: number[]) =>
  new Map(
    closes.map((c, i) => {
      const d = new Date(`${from}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + 7 * i);
      return [d.toISOString().slice(0, 10), c] as const;
    }),
  );
const W0 = '2024-01-01';
const N = 60;
const weekDate = (i: number) => {
  const d = new Date(`${W0}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 7 * i + 1);
  return d.toISOString().slice(0, 10);
};
// QQQ alternates +2% / −1%; AAA moves twice as much each week, then splits 2:1 in week 30.
const qqq = [100];
const aaa = [50];
for (let i = 1; i < N; i++) {
  const q = i % 2 ? 0.02 : -0.01;
  qqq.push(qqq[i - 1]! * (1 + q));
  aaa.push(aaa[i - 1]! * (1 + 2 * q));
}
const SPLIT_WEEK = 30;
const aaaRaw = aaa.map((p, i) => (i >= SPLIT_WEEK ? p / 2 : p));
const trades: PerfTrade[] = [
  { date: weekDate(0), symbol: 'AAA', type: 'BUY', units: 20, flowTHB: 34000, flowUSD: 1000, price: 50 },
  {
    date: weekDate(40),
    symbol: 'AAA',
    type: 'SEL',
    units: 10,
    flowTHB: 10 * aaaRaw[40]! * 34,
    flowUSD: 10 * aaaRaw[40]!,
    price: aaaRaw[40]!,
  },
];
const splits = [{ symbol: 'AAA', date: weekDate(SPLIT_WEEK), ratio: 2 }];
const result = weeklyPerformance({
  trades,
  splits,
  prices: new Map([['AAA', series(W0, aaaRaw)]]),
  fx: series(W0, Array(N).fill(34)),
  benchmarks: new Map([['QQQ', series(W0, qqq)]]),
  until: series(W0, qqq).size ? [...series(W0, qqq).keys()].at(-1)! : W0,
})!;
const a = perfAnalytics({ trades, splits, result });

describe('performance analytics (Experimental network page)', () => {
  it('a portfolio that moves twice as much as QQQ has beta ≈ 2 and twice the volatility', () => {
    expect(a.beta.beta).toBeCloseTo(2, 6);
    expect(a.beta.r2).toBeCloseTo(1, 6);
    const port = a.risk.find((x) => x.symbol === 'PORTFOLIO')!;
    const bench = a.risk.find((x) => x.symbol === 'QQQ')!;
    expect(port.beta).toBeCloseTo(2, 6);
    expect(bench.beta).toBeNull();
    expect(port.volatility! / bench.volatility!).toBeCloseTo(2, 1);
    expect(port.maxDrawdown).toBeCloseTo(-0.02, 6);
    expect(port.cagr).not.toBeNull();
  });

  it('calendar-year returns chain from the last week of the year before', () => {
    expect(a.yearly.years).toEqual([2024, 2025]);
    const q = a.yearly.series.find((s) => s.symbol === 'QQQ')!.values;
    const total = (1 + q[0]!) * (1 + q[1]!) - 1;
    expect(total).toBeCloseTo(a.risk.find((x) => x.symbol === 'QQQ')!.twr, 10);
  });

  it('price paths and trade prices are in today’s share terms across the split', () => {
    const path = a.paths.find((p) => p.symbol === 'AAA')!;
    expect(path.close[SPLIT_WEEK - 1]).toBeCloseTo(aaa[SPLIT_WEEK - 1]! / 2, 9);
    expect(path.close[SPLIT_WEEK]).toBeCloseTo(aaa[SPLIT_WEEK]! / 2, 9);
    expect(path.trades[0]!.price).toBeCloseTo(25, 9);
  });

  it('heldNow counts units across the split (20 → 40, then 25 sold leaves 15)', () => {
    expect(a.paths.find((p) => p.symbol === 'AAA')!.heldNow).toBe(true);
    const more = trades.map((t) => (t.type === 'SEL' ? { ...t, units: 25 } : t));
    const b = perfAnalytics({ trades: more, splits, result });
    expect(b.paths.find((p) => p.symbol === 'AAA')!.heldNow).toBe(true);
    const all = trades.map((t) => (t.type === 'SEL' ? { ...t, units: 40 } : t));
    expect(perfAnalytics({ trades: all, splits, result }).paths[0]!.heldNow).toBe(false);
  });

  it('buy timing compares the next quarter with QQQ, through the split', () => {
    expect(a.timing).toHaveLength(1);
    const t = a.timing[0]!;
    expect(t.ret).toBeCloseTo(aaa[TIMING_WEEKS]! / aaa[0]! - 1, 9);
    expect(t.bench).toBeCloseTo(qqq[TIMING_WEEKS]! / qqq[0]! - 1, 9);
  });

  it('contribution and hindsight in THB at market prices', () => {
    const last = N - 1;
    const held = 20 * 2 - 10; // 20 shares became 40 at the split; 10 (post-split) were sold later
    const valueNow = held * aaaRaw[last]! * 34;
    expect(a.contribution).toEqual([
      { symbol: 'AAA', gain: expect.closeTo(valueNow - (34000 - trades[1]!.flowTHB!), 6) },
    ]);
    expect(a.hindsight[0]!.worthNow).toBeCloseTo(10 * aaaRaw[last]! * 34, 6);
    expect(a.hindsight[0]!.proceeds).toBeCloseTo(trades[1]!.flowTHB!, 6);
  });
});
