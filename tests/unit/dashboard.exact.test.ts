import { describe, expect, it } from 'vitest';
import { buildDashboard, SANKEY_HELD, SANKEY_IN, SANKEY_SOLD, type DashFilters } from '@/features/dashboard/model';
import { tx } from './domain.helpers';

/**
 * Four trades, all offshore, hand-computed. The tx() helper makes total = gross + fee (BUY) or gross - fee (SEL).
 *
 *   #  date        type  sym  units  gross USD / THB   fee USD / THB   total USD / THB
 *   1  2026-01-05  BUY   AAA  2      100.00 / 3400     1.00 / 34       101.00 / 3434.00   (fx 34)
 *   2  2026-01-19  BUY   AAA  1       60.00 / 2040     0.50 / 17        60.50 / 2057.00   (fx 34)
 *   3  2026-02-02  BUY   BBB  1       50.00 / 1800     0.50 / 18        50.50 / 1818.00   (fx 36)
 *   4  2026-02-16  SEL   AAA  1       70.00 / 2450     0.50 / 17.50     69.50 / 2432.50
 */
const TODAY = '2026-03-10';
const ALL: DashFilters = { symbols: [], market: 'OFFSHORE', currency: 'THB' };
const trades = [
  tx({ id: 'a1', date: '2026-01-05', type: 'BUY', symbol: 'AAA', units: '2', gross: ['100.00', '3400.00'], fee: ['1.00', '34.00'] }),
  tx({ id: 'a2', date: '2026-01-19', type: 'BUY', symbol: 'AAA', units: '1', gross: ['60.00', '2040.00'], fee: ['0.50', '17.00'] }),
  tx({ id: 'b1', date: '2026-02-02', type: 'BUY', symbol: 'BBB', units: '1', gross: ['50.00', '1800.00'], fee: ['0.50', '18.00'] }),
  tx({ id: 'a3', date: '2026-02-16', type: 'SEL', symbol: 'AAA', units: '1', gross: ['70.00', '2450.00'], fee: ['0.50', '17.50'] }),
];
const m = buildDashboard(trades, [], ALL, TODAY);

describe('dashboard exact values (THB)', () => {
  it('KPIs', () => {
    expect(m.empty).toBe(false);
    expect(m.tradeCount).toBe(4);
    expect(m.currency).toBe('THB');
    expect(m.range).toEqual({ first: '2026-01-05', last: '2026-02-16' });
    expect(m.allSymbols).toEqual(['AAA', 'BBB']);
    expect(m.kpis.buys).toBe(3);
    expect(m.kpis.tickers).toBe(2);
    // invested = 3434 + 2057 + 1818 - 2432.50 = 4876.50 ; in USD 101 + 60.5 + 50.5 - 69.5 = 142.5
    expect(m.kpis.invested).toBeCloseTo(4876.5, 6);
    expect(m.kpis.investedOther).toBeCloseTo(142.5, 6);
    // fees over buys and sells: 34 + 17 + 18 + 17.5 = 86.5 ; gross 3400 + 2040 + 1800 + 2450 = 9690
    expect(m.kpis.feeTHB).toBeCloseTo(86.5, 6);
    expect(m.kpis.feePct).toBeCloseTo(86.5 / 9690, 10);
    // average FX over buys only: (3400 + 2040 + 1800) / (100 + 60 + 50) = 7240 / 210
    expect(m.kpis.avgFx).toBeCloseTo(7240 / 210, 8);
    // buys in Jan and Feb; today is in March (no buy yet) so the streak counts back from February
    expect(m.kpis.streak).toBe(2);
    expect(m.kpis.streakMax).toBe(2);
  });

  it('heatmap, monthly bars and the sales bars', () => {
    expect(m.heatmap.years).toEqual([2026]);
    expect(m.heatmap.days).toEqual([
      ['2026-01-05', 3434],
      ['2026-01-19', 2057],
      ['2026-02-02', 1818],
    ]);
    // sells get their own per-day series (total = gross - fee)
    expect(m.heatmap.sellDays).toEqual([['2026-02-16', 2432.5]]);
    // AAA: Jan 3434 + 2057 = 5491; BBB: Feb 1818; cumulative 5491, 7309
    expect(m.monthly.months).toEqual(['2026-01', '2026-02']);
    expect(m.monthly.series).toEqual([
      { name: 'AAA', data: [5491, 0] },
      { name: 'BBB', data: [0, 1818] },
    ]);
    expect(m.monthly.cumulative).toEqual([5491, 7309]);
    expect(m.monthlySells.series).toEqual([{ name: 'AAA', data: [0, 2432.5] }]);
    expect(m.monthlySells.cumulative).toEqual([0, 2432.5]);
  });

  it('timeline: invested per ticker, own price, moving average cost', () => {
    expect(m.timeline.map((t) => [t.symbol, t.invested])).toEqual([
      ['AAA', 5491],
      ['BBB', 1818],
    ]);
    // effective price = gross USD / units: 100 / 2 = 50, 60 / 1 = 60, 50 / 1 = 50
    expect(m.timeline[0]!.buys).toEqual([
      ['2026-01-05', 50, 3434],
      ['2026-01-19', 60, 2057],
    ]);
    expect(m.timeline[1]!.buys).toEqual([['2026-02-02', 50, 1818]]);
    // average cost in USD incl. fee: 101 / 2 = 50.5; (101 + 60.5) / 3 = 53.8333; after selling 1 of 3 still 53.8333
    const avg = m.timeline[0]!.avg;
    expect(avg.map(([d]) => d)).toEqual(['2026-01-05', '2026-01-19', '2026-02-16']);
    expect(avg[0]![1]).toBeCloseTo(50.5, 8);
    expect(avg[1]![1]).toBeCloseTo(161.5 / 3, 8);
    expect(avg[2]![1]).toBeCloseTo(161.5 / 3, 8);
    expect(m.timeline[1]!.avg).toEqual([['2026-02-02', 50.5]]);
  });

  it('fees by month, FX by day, capital line, exchanges, weekdays', () => {
    // Jan: fee 34 + 17 = 51 on gross 3400 + 2040 = 5440; Feb: fee 18 + 17.5 = 35.5 on gross 1800 + 2450 = 4250
    expect(m.fees.months).toEqual(['2026-01', '2026-02']);
    expect(m.fees.fee).toEqual([51, 35.5]);
    expect(m.fees.gross).toEqual([5440, 4250]);
    expect(m.fees.pct[0]).toBeCloseTo(51 / 5440, 10);
    expect(m.fees.pct[1]).toBeCloseTo(35.5 / 4250, 10);
    // 3400 / 100 = 34, 2040 / 60 = 34, 1800 / 50 = 36
    expect(m.fx.days).toEqual([
      ['2026-01-05', 34, 1],
      ['2026-01-19', 34, 1],
      ['2026-02-02', 36, 1],
    ]);
    // running net THB: 3434, + 2057 = 5491, + 1818 = 7309, - 2432.5 = 4876.5 ; USD 101, 161.5, 212, 142.5
    expect(m.capital.dates).toEqual(['2026-01-05', '2026-01-19', '2026-02-02', '2026-02-16']);
    expect(m.capital.thb).toEqual([3434, 5491, 7309, 4876.5]);
    expect(m.capital.ccy).toEqual([101, 161.5, 212, 142.5]);
    // all buys on the one OFFSHORE exchange label, 3434 + 2057 + 1818
    expect(m.exchanges).toEqual([{ name: 'OFFSHORE', value: 7309 }]);
    // 5 Jan, 19 Jan and 2 Feb 2026 are all Mondays (1 Jan 2026 is a Thursday)
    expect(m.weekdays).toEqual([3, 0, 0, 0, 0, 0, 0]);
  });

  it('holdings: the sankey and the concentration use FIFO cost (gross + fee, THB)', () => {
    // FIFO: AAA lots 3434 (2 units) and 2057 (1 unit). Selling 1 unit takes half of lot 1: 1717. Held 3434 - 1717 + 2057 = 3774.
    expect(m.sankey.links).toEqual([
      { source: SANKEY_IN, target: 'AAA', value: 5491 },
      { source: 'AAA', target: SANKEY_SOLD, value: 1717 },
      { source: 'AAA', target: SANKEY_HELD, value: 3774 },
      { source: SANKEY_IN, target: 'BBB', value: 1818 },
      { source: 'BBB', target: SANKEY_HELD, value: 1818 },
    ]);
    // cost basis AAA 3774, BBB 1818, total 5592
    const c = m.concentration!;
    expect(c.weights.map((w) => [w.symbol, Number(w.costBasisTHB)])).toEqual([
      ['AAA', 3774],
      ['BBB', 1818],
    ]);
    expect(c.top1).toBeCloseTo(3774 / 5592, 10);
    expect(c.top3).toBeCloseTo(1, 10);
    // HHI = 10000 * (3774^2 + 1818^2) / 5592^2 = 10000 * 17548200 / 31270464
    expect(c.hhi).toBeCloseTo((10000 * 17548200) / 31270464, 4);
    expect(c.level).toBe('CONCENTRATED');
  });
});

describe('dashboard exact values (other views of the same fixture)', () => {
  it('USD view: trade-currency amounts, THB as the secondary figure', () => {
    const usd = buildDashboard(trades, [], { ...ALL, currency: 'USD' }, TODAY);
    expect(usd.kpis.invested).toBeCloseTo(142.5, 6);
    expect(usd.kpis.investedOther).toBeCloseTo(4876.5, 6);
    // AAA 101 + 60.5 = 161.5 in January, BBB 50.5 in February
    expect(usd.monthly.series).toEqual([
      { name: 'AAA', data: [161.5, 0] },
      { name: 'BBB', data: [0, 50.5] },
    ]);
    expect(usd.monthlySells.cumulative).toEqual([0, 69.5]);
  });

  it('one ticker: only its trades and money; the picker still lists both', () => {
    const a = buildDashboard(trades, [], { ...ALL, symbols: ['AAA'] }, TODAY);
    expect(a.allSymbols).toEqual(['AAA', 'BBB']);
    expect(a.tradeCount).toBe(3);
    expect(a.kpis.buys).toBe(2);
    expect(a.kpis.tickers).toBe(1);
    // 3434 + 2057 - 2432.5 = 3058.5
    expect(a.kpis.invested).toBeCloseTo(3058.5, 6);
    // (3400 + 2040) / (100 + 60) = 5440 / 160 = 34
    expect(a.kpis.avgFx).toBeCloseTo(34, 8);
    expect(a.kpis.streakMax).toBe(1); // January only: February's buy was BBB
  });

  it('date range: the range cuts trades, but the ledger and capital keep what came before', () => {
    const f = buildDashboard(trades, [], { ...ALL, from: '2026-02-01' }, TODAY);
    expect(f.tradeCount).toBe(2);
    expect(f.kpis.buys).toBe(1);
    // the series runs from the start: 4876.5 is still the money in the market on 16 Feb
    expect(f.kpis.invested).toBeCloseTo(4876.5, 6);
    expect(f.capital.dates).toEqual(['2026-02-02', '2026-02-16']);
    expect(f.capital.thb).toEqual([7309, 4876.5]);
    expect(f.monthly.months).toEqual(['2026-02']);
    expect(f.monthly.series).toEqual([{ name: 'BBB', data: [1818] }]);
  });

  it('a cancelled trade changes nothing', () => {
    const voided = tx({ date: '2026-02-20', type: 'BUY', symbol: 'CCC', units: '9', gross: ['900.00', '31500.00'], excluded: true });
    const v = buildDashboard([...trades, voided], [], ALL, TODAY);
    expect(v.kpis.buys).toBe(3);
    expect(v.kpis.invested).toBeCloseTo(4876.5, 6);
    expect(v.allSymbols).toEqual(['AAA', 'BBB']);
  });
});
