import { describe, expect, it } from 'vitest';
import { perfAnalytics } from '@/domain/perfAnalytics';
import { weeklyPerformance, type PerfTrade } from '@/domain/performance';

/** Average cost on the price path, gain per ticker week by week, and money in vs out per ticker. */

const W0 = '2024-01-01';
const N = 60;
const series = (closes: number[]) =>
  new Map(
    closes.map((c, i) => {
      const d = new Date(`${W0}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + 7 * i);
      return [d.toISOString().slice(0, 10), c] as const;
    }),
  );
const weekDate = (i: number) => {
  const d = new Date(`${W0}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 7 * i + 1);
  return d.toISOString().slice(0, 10);
};
const FX = 34;
const SPLIT_WEEK = 30;
// AAA rises 1% a week (split-adjusted), splits 2:1 in week 30; BBB is flat at 10.
const aaa = Array.from({ length: N }, (_, i) => 50 * 1.01 ** i);
const aaaRaw = aaa.map((p, i) => (i >= SPLIT_WEEK ? p / 2 : p));
const bbb = Array(N).fill(10) as number[];
const trade = (i: number, symbol: string, type: PerfTrade['type'], units: number, price: number): PerfTrade => ({
  date: weekDate(i),
  symbol,
  type,
  units,
  flowTHB: type === 'BUY' || type === 'SEL' ? units * price * FX : null,
  flowUSD: type === 'BUY' || type === 'SEL' ? units * price : 0,
  price,
});
const trades: PerfTrade[] = [
  trade(0, 'AAA', 'BUY', 20, 50), // 20 → 40 shares at the split: 25 USD each in today's terms
  trade(40, 'AAA', 'SEL', 10, aaaRaw[40]!),
  trade(45, 'AAA', 'BUY', 10, aaaRaw[45]!),
  trade(5, 'BBB', 'BUY', 100, 10),
  trade(20, 'BBB', 'SEL', 100, 10),
];
const splits = [{ symbol: 'AAA', date: weekDate(SPLIT_WEEK), ratio: 2 }];
const result = weeklyPerformance({
  trades,
  splits,
  prices: new Map([
    ['AAA', series(aaaRaw)],
    ['BBB', series(bbb)],
  ]),
  fx: series(Array(N).fill(FX)),
  benchmarks: new Map(),
  until: [...series(aaa).keys()].at(-1)!,
})!;
const a = perfAnalytics({ trades, splits, result });
const last = N - 1;

describe('average cost on the price path', () => {
  const avg = a.paths.find((p) => p.symbol === 'AAA')!.avgCost;

  it('is the cost per share in today’s share terms, unchanged by the split', () => {
    expect(avg[0]).toBeCloseTo(25, 9);
    expect(avg[SPLIT_WEEK]).toBeCloseTo(25, 9);
  });

  it('a sale leaves the average as it was; a later buy moves it', () => {
    expect(avg[40]).toBeCloseTo(25, 9);
    expect(avg[45]).toBeCloseTo((30 * 25 + 10 * aaaRaw[45]!) / 40, 9);
    expect(avg[last]).toBeCloseTo(avg[45]!, 9);
  });

  it('is null while nothing is held', () => {
    const b = a.paths.find((p) => p.symbol === 'BBB')!.avgCost;
    expect(b[4]).toBeNull();
    expect(b[5]).toBeCloseTo(10, 9);
    expect(b[20]).toBeNull();
  });
});

describe('gain per ticker, week by week', () => {
  it('starts at zero on the first buy and ends at the contribution gain', () => {
    const g = result.gainBySymbol['AAA']!;
    expect(g[0]).toBeCloseTo(0, 6);
    expect(g[10]).toBeCloseTo(20 * aaaRaw[10]! * FX - 34000, 6);
    const gain = a.contribution.find((x) => x.symbol === 'AAA')!.gain;
    expect(g[last]).toBeCloseTo(gain, 6);
  });

  it('a ticker sold at cost stays at zero after the sale', () => {
    const g = result.gainBySymbol['BBB']!;
    expect(g[5]).toBeCloseTo(0, 6);
    expect(g[last]).toBeCloseTo(0, 6);
  });
});

describe('money in vs out per ticker', () => {
  it('splits each ticker into bought, sold and held now, largest buys first', () => {
    expect(a.capital.map((x) => x.symbol)).toEqual(['AAA', 'BBB']);
    const x = a.capital[0]!;
    expect(x.bought).toBeCloseTo(34000 + 10 * aaaRaw[45]! * FX, 6);
    expect(x.proceeds).toBeCloseTo(10 * aaaRaw[40]! * FX, 6);
    expect(x.valueNow).toBeCloseTo(40 * aaaRaw[last]! * FX, 6);
    expect(a.capital[1]).toEqual({ symbol: 'BBB', bought: 34000, proceeds: 34000, valueNow: 0 });
  });
});
