import { describe, expect, it } from 'vitest';
import Decimal from 'decimal.js';
import { runLedger, type Position } from '@/domain/lots';
import { realizedSummary, unrealized } from '@/domain/pnl';
import {
  buyPricePercentiles,
  buysByWeekday,
  concentration,
  dcaConsistency,
  dipBuyIndex,
  effectiveFxByMonth,
  feeStats,
  investedSeries,
  streaks,
  tradeSizeHistogram,
} from '@/domain/metrics';
import { tx } from './domain.helpers';

const eq = (actual: string, expected: string) =>
  expect(new Decimal(actual).toFixed(8)).toBe(new Decimal(expected).toFixed(8));

describe('realized summary (spec §5.2)', () => {
  const txs = [
    tx({ id: 'a1', date: '2024-03-01', type: 'BUY', symbol: 'AAPL', units: '2', gross: ['200.00', '7000.00'] }),
    tx({ id: 'a2', date: '2024-06-01', type: 'SEL', symbol: 'AAPL', units: '1', gross: ['150.00', '5400.00'] }),
    tx({ id: 'a3', date: '2025-02-01', type: 'SEL', symbol: 'AAPL', units: '1', gross: ['90.00', '3060.00'] }),
    tx({ id: 'k1', date: '2024-01-01', type: 'BUY', symbol: 'KO', units: '1', gross: ['60.00', '2100.00'] }),
    tx({ id: 'k2', date: '2024-09-01', type: 'SEL', symbol: 'KO', units: '1', gross: ['70.00', '2310.00'] }),
  ];
  const s = realizedSummary(runLedger({ transactions: txs, method: 'FIFO' }).matches);

  it('totals, per year and per symbol', () => {
    eq(s.total.gainCcy, '50'); // (150−100) + (90−100) + (70−60)
    eq(s.total.gainTHB, '1670'); // (5400−3500) + (3060−3500) + (2310−2100)
    expect(s.total.matches).toBe(3);
    expect(s.byYear.map((y) => [y.year, y.market, y.totals.gainCcy])).toEqual([
      [2024, 'OFFSHORE', '60'],
      [2025, 'OFFSHORE', '-10'],
    ]);
    expect(s.bySymbol.map((x) => [x.symbol, x.totals.gainCcy])).toEqual([
      ['AAPL', '40'],
      ['KO', '10'],
    ]);
    eq(new Decimal(s.total.fxComponentTHB).plus(s.total.priceComponentTHB).toFixed(), s.total.gainTHB);
  });
});

describe('unrealized (spec §5.3): price source order and labels', () => {
  const pos = (over: Partial<Position>): Position => ({
    market: 'OFFSHORE',
    symbol: 'AAPL',
    currency: 'USD',
    instrument: 'STOCK',
    units: '2',
    costBasisCcy: '200',
    costBasisTHB: '7000',
    avgCostCcy: '100',
    firstBuy: '2025-01-01',
    lastBuy: '2025-01-01',
    buyCount: 1,
    lastPrice: '110',
    lastTradeDate: '2025-03-01',
    lastFx: '34',
    ...over,
  });
  const positions = [
    pos({}),
    pos({ symbol: 'KO', lastPrice: '60', lastFx: '35', lastTradeDate: '2025-04-01' }),
    pos({
      symbol: 'PTT',
      market: 'TH',
      currency: 'THB',
      costBasisCcy: '60',
      costBasisTHB: '60',
      lastPrice: '33',
      lastFx: null,
    }),
  ];

  it('manual > statement > last own trade; offshore valued at the latest own FX, Thai at 1', () => {
    const u = unrealized(positions, {
      manual: { AAPL: '120' },
      statement: { AAPL: { price: '1', asOf: '2025-03-31' }, KO: { price: '65', asOf: '2025-03-31' } },
    });
    expect(u.map((x) => [x.symbol, x.price, x.priceSource, x.priceAsOf])).toEqual([
      ['AAPL', '120', 'MANUAL', ''],
      ['KO', '65', 'STATEMENT', '2025-03-31'],
      ['PTT', '33', 'LAST_TRADE', '2025-03-01'],
    ]);
    expect(u.map((x) => [x.fx, x.fxSource])).toEqual([
      ['35', 'LAST_TRADE'],
      ['35', 'LAST_TRADE'],
      ['1', 'THB'],
    ]);
    eq(u[0]!.unrealizedCcy, '40'); // 2 × 120 − 200
    eq(u[0]!.unrealizedTHB!, '1400'); // 240 × 35 − 7000
    eq(u[2]!.unrealizedTHB!, '6'); // 2 × 33 − 60
  });

  it('a manual FX rate wins; with no FX at all the THB value is unknown (null), never a guess', () => {
    expect(unrealized(positions, { fxNow: '33.5' })[0]).toMatchObject({
      fx: '33.5',
      fxSource: 'MANUAL',
      marketValueTHB: '7370',
    }); // 2 × 110 × 33.5
    expect(unrealized([pos({ lastFx: null })])[0]!.fx).toBeNull();
  });
});

/*
 * Metrics fixture: AAPL bought monthly Jan–Apr 2025 (one dip), KO twice, one sale.
 *   date        type sym   units gross USD / THB      fee USD / THB
 */
const M = [
  tx({
    id: 'm1',
    date: '2025-01-06',
    type: 'BUY',
    symbol: 'AAPL',
    units: '1',
    gross: ['100.00', '3400.00'],
    fee: ['0.10', '3.40'],
  }),
  tx({
    id: 'm2',
    date: '2025-02-05',
    type: 'BUY',
    symbol: 'AAPL',
    units: '1',
    gross: ['90.00', '3150.00'],
    fee: ['0.10', '3.50'],
  }),
  tx({
    id: 'm3',
    date: '2025-03-07',
    type: 'BUY',
    symbol: 'AAPL',
    units: '1',
    gross: ['95.00', '3230.00'],
    fee: ['0.10', '3.40'],
  }),
  tx({
    id: 'm4',
    date: '2025-04-04',
    type: 'BUY',
    symbol: 'AAPL',
    units: '1',
    gross: ['100.00', '3300.00'],
    fee: ['0.10', '3.30'],
  }),
  tx({
    id: 'k1',
    date: '2025-01-06',
    type: 'BUY',
    symbol: 'KO',
    units: '2',
    gross: ['120.00', '4080.00'],
    fee: ['0.20', '6.80'],
  }),
  tx({
    id: 'k2',
    date: '2025-03-03',
    type: 'SEL',
    symbol: 'KO',
    units: '1',
    gross: ['65.00', '2210.00'],
    fee: ['0.10', '3.40'],
  }),
  tx({ id: 'xx', date: '2025-03-04', type: 'BUY', symbol: 'KO', units: '9', gross: ['1.00', '34.00'], excluded: true }),
];

describe('dashboard metrics (spec §5.4), hand-calculated', () => {
  it('invested capital: Σ BUY total − Σ SEL total, cumulative, per trade date', () => {
    const s = investedSeries(M);
    expect(s.map((p) => p.date)).toEqual(['2025-01-06', '2025-02-05', '2025-03-03', '2025-03-07', '2025-04-04']);
    eq(s[0]!.investedTHB, '7490.2'); // 3403.40 + 4086.80
    eq(s[2]!.investedTHB, '8437.1'); // + 3153.50 − 2206.60
    eq(s.at(-1)!.investedTHB, '14973.8'); // + 3233.40 + 3303.30
    eq(s.at(-1)!.investedCcy, '440.7'); // 505.60 bought − 64.90 sold
  });

  it('fee % by month and by ticker', () => {
    const f = feeStats(M);
    eq(f.total.feeTHB, '23.8');
    eq(f.total.grossTHB, '19370');
    expect(f.byMonth.map((x) => x.key)).toEqual(['2025-01', '2025-02', '2025-03', '2025-04']);
    expect(f.byMonth[0]!.pct).toBeCloseTo(10.2 / 7480, 10);
    expect(f.bySymbol.map((x) => x.key)).toEqual(['AAPL', 'KO']);
    expect(feeStats([]).total.pct).toBeNull();
  });

  it('effective FX paid per month (buys only)', () => {
    const fx = effectiveFxByMonth(M);
    expect(fx.map((x) => x.month)).toEqual(['2025-01', '2025-02', '2025-03', '2025-04']);
    eq(fx[0]!.fx, '34'); // (3400 + 4080) / (100 + 120)
    eq(fx[1]!.fx, '35');
  });

  it('concentration: weights 50/30/20 → HHI 3,800, Effective N 2.63, concentrated', () => {
    const p = (symbol: string, costBasisTHB: string) => ({ symbol, costBasisTHB }) as Position;
    const c = concentration([p('A', '500'), p('B', '300'), p('C', '200')])!;
    expect(c.hhi).toBeCloseTo(3800, 6);
    expect(c.level).toBe('CONCENTRATED');
    expect(c.effectiveN).toBeCloseTo(1 / 0.38, 6);
    expect([c.top1, c.top3, c.top5]).toEqual([0.5, 1, 1]);
    expect(concentration([])).toBeNull();
    const even = concentration('ABCDEFGHIJ'.split('').map((s) => p(s, '1')))!;
    expect(even.level).toBe('DIVERSIFIED');
    expect(concentration([p('A', '1'), p('B', '1'), p('C', '1'), p('D', '1'), p('E', '1')])!.level).toBe('MODERATE');
  });

  it('DCA consistency: AAPL bought ~monthly with similar amounts scores high; KO has < 3 buy days', () => {
    const d = dcaConsistency(M);
    expect(d.map((x) => x.symbol)).toEqual(['AAPL']);
    expect(d[0]!.buyDays).toBe(4);
    expect(d[0]!.score).toBeGreaterThan(90);
    // perfectly regular: same gap, same amount
    const regular = [0, 1, 2].map((i) =>
      tx({ date: `2025-0${i + 1}-01`, type: 'BUY', symbol: 'R', units: '1', gross: ['10.00', '340.00'] }),
    );
    // gaps 31, 28 days: small CV, amounts identical
    expect(dcaConsistency(regular)[0]!.cvAmount).toBe(0);
  });

  it('streaks: Jan–Apr = 4 months; current survives the first days of a month without a buy', () => {
    expect(streaks(M, '2025-04-20').monthly).toEqual({ current: 4, max: 4 });
    expect(streaks(M, '2025-05-02').monthly).toEqual({ current: 4, max: 4 });
    expect(streaks(M, '2025-06-10').monthly).toEqual({ current: 0, max: 4 });
    const weekly = streaks(M, '2025-04-04').weekly;
    expect(weekly.max).toBe(1);
    expect(weekly.current).toBe(1);
    expect(streaks([], '2025-01-01')).toEqual({ monthly: { current: 0, max: 0 }, weekly: { current: 0, max: 0 } });
  });

  it('Dip-Buy Index: AAPL dipped once vs last (90 < 100×0.98) and once below average', () => {
    const { tickers, overall } = dipBuyIndex(M);
    const aapl = tickers.find((t) => t.symbol === 'AAPL')!;
    expect(aapl.buys).toBe(4);
    // vs last: m2 90 < 98 ✓, m3 95 vs 90 ✗, m4 100 vs 95 ✗ → 1/3
    expect(aapl.dipVsLast).toBeCloseTo(1 / 3, 10);
    // vs avg: m2 90 < 100.10 ✓; m3 95 < 95.10 ✓; m4 100 vs 95.10 ✗ → 2/3
    expect(aapl.dipVsAvg).toBeCloseTo(2 / 3, 10);
    expect(aapl.dbi).toBeCloseTo(50, 10);
    expect(aapl.avgDownDepth).toBeCloseTo(((100.1 - 90) / 100.1 + (95.1 - 95) / 95.1) / 2, 10);
    const ko = tickers.find((t) => t.symbol === 'KO')!;
    expect(ko).toMatchObject({ buys: 1, dipVsLast: null, dipVsAvg: null, dbi: null });
    expect(overall).toBeCloseTo(50, 10); // only AAPL has a score
    const pts = dipBuyIndex(M).points.filter((x) => x.symbol === 'AAPL');
    expect(pts.map((x) => x.date)).toEqual(['2025-02-05', '2025-03-07', '2025-04-04']); // the first buy has no average yet
    expect(pts[0]!.belowAvg).toBeCloseTo((100.1 - 90) / 100.1, 10);
    expect(pts[2]!.belowAvg).toBeLessThan(0); // bought above the average
    expect(pts[0]!.amountTHB).toBeCloseTo(3153.5, 10);
    expect(dipBuyIndex([]).overall).toBeNull();
  });

  it('buy-price percentile within the prices the user paid', () => {
    const p = buyPricePercentiles(M).filter((x) => x.symbol === 'AAPL');
    expect(p.map((x) => x.percentile)).toEqual([1, 0, 0.5, 1]);
    expect(buyPricePercentiles(M).find((x) => x.symbol === 'KO')!.percentile).toBe(0);
  });

  it('trade size histogram (log bins) and weekday counts', () => {
    const h = tradeSizeHistogram(M);
    expect(h.find((b) => b.from === 3000)!.count).toBe(5); // AAPL ×4 (~3,200–3,400 THB) + KO 4,086.80
    expect(h.find((b) => b.from === 3000)!.to).toBe(10000);
    expect(h.at(-1)!.to).toBeNull();
    expect(h.reduce((s, b) => s + b.count, 0)).toBe(5);
    // Mon 6 Jan ×2, Wed 5 Feb, Fri 7 Mar, Fri 4 Apr
    expect(buysByWeekday(M)).toEqual([2, 0, 1, 0, 2, 0, 0]);
  });
});

describe('metric edge cases', () => {
  it('DBI: a position of only free reward shares has no average cost (no ÷ 0)', () => {
    const txs = [
      tx({ date: '2025-01-01', type: 'REW', symbol: 'R', units: '0.1', gross: ['0.00', '0.00'] }),
      tx({ date: '2025-01-02', type: 'BUY', symbol: 'R', units: '1', gross: ['50.00', '1700.00'] }),
    ];
    const { tickers, points } = dipBuyIndex(txs);
    expect(points).toEqual([]);
    expect(tickers[0]).toMatchObject({ dipVsAvg: null, dbi: null });
  });

  it('missing THB counts as 0; a month with no USD gross has no FX; zero amounts do not divide by zero', () => {
    const free = [0, 1, 2].map((i) =>
      tx({
        date: `2025-0${i + 1}-10`,
        type: 'BUY',
        symbol: 'Z',
        units: '1',
        gross: ['0.00', null],
        fee: ['0.00', null],
      }),
    );
    expect(investedSeries(free).at(-1)!.investedTHB).toBe('0');
    expect(effectiveFxByMonth([tx({ date: '2025-01-01', type: 'BUY', units: '1', gross: ['0.00', '0.00'] })])).toEqual(
      [],
    );
    expect(dcaConsistency(free)[0]).toMatchObject({ cvAmount: 0 });
    expect(tradeSizeHistogram(free)[0]!.count).toBe(3);
  });

  it('ties sort by symbol', () => {
    const regular = (symbol: string) =>
      [0, 1, 2].map((i) =>
        tx({ date: `2025-0${i + 1}-01`, type: 'BUY', symbol, units: '1', gross: ['10.00', '340.00'] }),
      );
    expect(dcaConsistency([...regular('B'), ...regular('A')]).map((x) => x.symbol)).toEqual(['A', 'B']);
    expect(dipBuyIndex([...regular('B'), ...regular('A')]).tickers.map((x) => x.symbol)).toEqual(['A', 'B']);
  });

  it('DBI: reward shares join the average but are not a trade price; a sale before any buy changes nothing', () => {
    const txs = [
      tx({ date: '2025-01-01', type: 'SEL', symbol: 'Q', units: '1', gross: ['50.00', '1700.00'] }),
      tx({ date: '2025-01-02', type: 'SEL', symbol: 'S', units: '1', gross: ['50.00', '1700.00'] }),
      tx({ date: '2025-01-03', type: 'BUY', symbol: 'Q', units: '1', gross: ['40.00', '1360.00'] }),
      tx({ date: '2025-01-04', type: 'REW', symbol: 'Q', units: '1', gross: ['0.00', '0.00'] }),
      tx({ date: '2025-01-05', type: 'BUY', symbol: 'Q', units: '1', gross: ['30.00', '1020.00'] }),
    ];
    const { tickers } = dipBuyIndex(txs);
    expect(tickers.map((t) => t.symbol)).toEqual(['Q']); // S only sold: no buys, no score
    const q = tickers[0]!;
    // buy 1 at 40 after a sale at 50: a dip vs last; buy 2 at 30: vs last 40 (the REW price is skipped) → dip;
    // average before buy 2 = 40 / 2 units = 20 → 30 is above it
    expect(q).toMatchObject({ dipVsLast: 1, dipVsAvg: 0, dbi: 50, avgDownDepth: null });
  });
});
