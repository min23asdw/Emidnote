import { describe, expect, it } from 'vitest';
import { runLedger, type Position } from '@/domain/lots';
import { realizedSummary, unrealized } from '@/domain/pnl';
import {
  buysByWeekday,
  concentration,
  dcaConsistency,
  dipBuyIndex,
  effectiveFxByMonth,
  streaks,
  tradeSizeHistogram,
} from '@/domain/metrics';
import { tx } from './domain.helpers';

/* Hand-calculated cases added after mutation testing showed these boundaries were unpinned. */

const latestFxOf = (u: { fx: string | null }[]) => u[0]!.fx;

const buy = (date: string, symbol: string, ccy: string, thb: string, units = '1', extra: object = {}) => ({
  ...tx({ date, type: 'BUY', symbol, units, gross: [ccy, thb] }),
  ...extra,
});

describe('concentration levels and Top-N', () => {
  const p = (symbol: string, costBasisTHB: string) => ({ symbol, costBasisTHB }) as Position;

  it('HHI of exactly 2,500 (four equal holdings) is still MODERATE; above it is CONCENTRATED', () => {
    const four = concentration(['A', 'B', 'C', 'D'].map((s) => p(s, '10')))!;
    expect(four.hhi).toBe(2500); // 4 × 0.25² × 10,000
    expect(four.level).toBe('MODERATE');
    const skewed = concentration([p('A', '26'), p('B', '25'), p('C', '25'), p('D', '24')])!;
    expect(skewed.hhi).toBeGreaterThan(2500);
    expect(skewed.level).toBe('CONCENTRATED');
  });

  it('seven equal holdings (HHI 1,428.6) are DIVERSIFIED, six (1,666.7) MODERATE', () => {
    expect(concentration('ABCDEFG'.split('').map((s) => p(s, '1')))!.level).toBe('DIVERSIFIED');
    expect(concentration('ABCDEF'.split('').map((s) => p(s, '1')))!.level).toBe('MODERATE');
  });

  it('Top-1/3/5 shares with six holdings: 30 / 75 / 95 %', () => {
    const c = concentration([p('A', '30'), p('B', '25'), p('C', '20'), p('D', '10'), p('E', '10'), p('F', '5')])!;
    expect(c.top1).toBeCloseTo(0.3, 12);
    expect(c.top3).toBeCloseTo(0.75, 12);
    expect(c.top5).toBeCloseTo(0.95, 12);
    expect(c.weights.map((w) => w.symbol)).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
  });
});

describe('DCA consistency, exact', () => {
  it('gaps 10 and 20 days, amounts 100/200/300: CV(gap) = 1/3, CV(amount) = 0.40825, score 62.92', () => {
    // gaps: mean 15, population variance (25 + 25) / 2 = 25, sd 5 → 1/3
    // amounts: mean 200, variance (10,000 + 0 + 10,000) / 3, sd 81.65 → 0.408248
    const txs = [
      buy('2025-01-01', 'X', '10', '100'),
      buy('2025-01-11', 'X', '10', '200'),
      buy('2025-01-31', 'X', '10', '300'),
    ];
    const [s] = dcaConsistency(txs);
    expect(s!.buyDays).toBe(3);
    expect(s!.cvGap).toBeCloseTo(1 / 3, 10);
    expect(s!.cvAmount).toBeCloseTo(Math.sqrt(20000 / 3) / 200, 10);
    expect(s!.score).toBeCloseTo(100 * (1 - (1 / 3 + Math.sqrt(20000 / 3) / 200) / 2), 8);
  });

  it('erratic buying bottoms out at score 0, never negative', () => {
    // gaps 1 and 99 days (CV 0.98), amounts 1/1/1000 (CV 1.41): (0.98 + 1.41) / 2 > 1
    const txs = [
      buy('2025-01-01', 'X', '1', '1'),
      buy('2025-01-02', 'X', '1', '1'),
      buy('2025-04-11', 'X', '1', '1000'),
    ];
    expect(dcaConsistency(txs)[0]!.score).toBe(0);
  });

  it('two buy days are too few, even with many orders; same-day orders are one purchase', () => {
    const two = [buy('2025-01-01', 'X', '1', '1'), buy('2025-01-01', 'X', '1', '1'), buy('2025-02-01', 'X', '1', '1')];
    expect(dcaConsistency(two)).toEqual([]);
    const three = [...two, buy('2025-03-01', 'X', '1', '2')];
    expect(dcaConsistency(three)[0]).toMatchObject({ buyDays: 3 });
    // day amounts 2, 1, 2: mean 5/3, variance (2 × (1/3)² + (2/3)²) / 3 = 2/9; gaps 31, 28: CV 1.5 / 29.5
    expect(dcaConsistency(three)[0]!.cvAmount).toBeCloseTo(Math.sqrt(2 / 9) / (5 / 3), 10);
    expect(dcaConsistency(three)[0]!.cvGap).toBeCloseTo(1.5 / 29.5, 10);
  });
});

describe('streaks across week and year boundaries', () => {
  it('buys on Sunday 12 Jan and Monday 13 Jan are two consecutive ISO weeks', () => {
    const txs = [buy('2025-01-12', 'X', '1', '1'), buy('2025-01-13', 'X', '1', '1')];
    expect(streaks(txs, '2025-01-14').weekly).toEqual({ current: 2, max: 2 });
    // a skipped week breaks the run
    const gap = [buy('2025-01-06', 'X', '1', '1'), buy('2025-01-20', 'X', '1', '1')];
    expect(streaks(gap, '2025-01-21').weekly).toEqual({ current: 1, max: 1 });
  });

  it('December and January are consecutive months', () => {
    const txs = [buy('2024-12-15', 'X', '1', '1'), buy('2025-01-15', 'X', '1', '1'), buy('2025-02-15', 'X', '1', '1')];
    expect(streaks(txs, '2025-02-20').monthly).toEqual({ current: 3, max: 3 });
  });
});

describe('Dip-Buy Index boundaries', () => {
  it('a buy exactly 2% under the last trade is not a dip (strictly more than θ); 3% under is', () => {
    const at = (second: string) =>
      dipBuyIndex([buy('2025-01-01', 'X', '100', '3400'), buy('2025-02-01', 'X', second, '3400')]).tickers[0]!;
    expect(at('98').dipVsLast).toBe(0);
    expect(at('99').dipVsLast).toBe(0);
    expect(at('97').dipVsLast).toBe(1);
  });

  it('a buy at exactly the average cost is not below average', () => {
    const t = dipBuyIndex([buy('2025-01-01', 'X', '100', '3400'), buy('2025-02-01', 'X', '100', '3400')]).tickers[0]!;
    expect(t.dipVsAvg).toBe(0);
    expect(t.avgDownDepth).toBeNull();
  });

  it('overall DBI weights tickers by the baht invested, not equally', () => {
    // A: 100 then 90 → dips vs last and vs avg → DBI 100, invested (100 + 90) × 30 = 5,700
    // B: 100 then 100 → DBI 0, invested 6,000
    const txs = [
      buy('2025-01-01', 'A', '100', '3000'),
      buy('2025-02-01', 'A', '90', '2700'),
      buy('2025-01-01', 'B', '100', '3000'),
      buy('2025-02-01', 'B', '100', '3000'),
    ];
    const r = dipBuyIndex(txs);
    expect(r.tickers.map((t) => [t.symbol, t.dbi, t.investedTHB])).toEqual([
      ['A', 100, '5700'],
      ['B', 0, '6000'],
    ]);
    expect(r.overall).toBeCloseTo((100 * 5700) / 11700, 10); // 48.72, an equal mean would say 50
  });
});

describe('distributions', () => {
  it('trade size bins are lower-inclusive: exactly 100 baht is in [100, 300), 1,000,000 in the open top bin', () => {
    const sizes = ['0.00', '99.99', '100.00', '299.99', '300.00', '1000000.00'].map((v, i) =>
      buy(`2025-01-0${i + 1}`, 'X', '1', v),
    );
    const h = tradeSizeHistogram(sizes);
    expect(h.map((b) => b.count)).toEqual([2, 2, 1, 0, 0, 0, 0, 0, 0, 1]);
    expect(h.at(-1)).toEqual({ from: 1_000_000, to: null, count: 1 });
  });

  it('weekday counts: Monday first, Sunday last', () => {
    // 2025-01-05 is a Sunday, 2025-01-06 a Monday, 2025-01-08 a Wednesday (twice)
    const txs = ['2025-01-05', '2025-01-06', '2025-01-08', '2025-01-08'].map((d) => buy(d, 'X', '1', '1'));
    expect(buysByWeekday(txs)).toEqual([1, 0, 2, 0, 0, 0, 1]);
  });

  it('effective FX per month ignores Thai-market buys (THB / THB would drag it to 1)', () => {
    const th = tx({ date: '2025-01-05', type: 'BUY', symbol: 'PTT', market: 'TH', units: '1', gross: ['1000.00', '1000.00'] });
    const fx = effectiveFxByMonth([buy('2025-01-02', 'X', '100', '3400'), th]);
    expect(fx).toEqual([{ month: '2025-01', fx: '34' }]);
  });
});

describe('realized summary and valuation grouping', () => {
  it('one year with offshore and Thai sales is two rows (market), ordered OFFSHORE then TH', () => {
    const off = [
      tx({ id: 'o1', date: '2025-01-01', type: 'BUY', symbol: 'AAA', units: '1', gross: ['10.00', '340.00'] }),
      tx({ id: 'o2', date: '2025-02-01', type: 'SEL', symbol: 'AAA', units: '1', gross: ['15.00', '525.00'] }),
    ];
    const th = [
      tx({ id: 't1', date: '2025-01-01', type: 'BUY', symbol: 'AAA', market: 'TH', units: '1', gross: ['100.00', '100.00'] }),
      tx({ id: 't2', date: '2025-03-01', type: 'SEL', symbol: 'AAA', market: 'TH', units: '1', gross: ['130.00', '130.00'] }),
    ];
    const s = realizedSummary(runLedger({ transactions: [...th, ...off], method: 'FIFO' }).matches);
    expect(s.byYear.map((y) => [y.year, y.market, y.totals.gainTHB, y.totals.matches])).toEqual([
      [2025, 'OFFSHORE', '185', 1], // 525 − 340
      [2025, 'TH', '30', 1],
    ]);
    expect(s.bySymbol.map((x) => [x.market, x.symbol, x.totals.gainTHB])).toEqual([
      ['OFFSHORE', 'AAA', '185'],
      ['TH', 'AAA', '30'],
    ]);
    expect(s.total.gainTHB).toBe('215');
  });

  it('the valuation rate is the latest own-trade rate across holdings, whatever the symbol order', () => {
    const early = tx({ date: '2025-01-02', type: 'BUY', symbol: 'AAA', units: '1', gross: ['10.00', '300.00'] });
    const late = tx({ date: '2025-03-02', type: 'BUY', symbol: 'ZZZ', units: '1', gross: ['10.00', '400.00'] });
    expect(latestFxOf(unrealized(runLedger({ transactions: [early, late], method: 'FIFO' }).positions))).toBe('40');
    const early2 = { ...early, symbol: 'ZZZ' };
    const late2 = { ...late, symbol: 'AAA' };
    expect(latestFxOf(unrealized(runLedger({ transactions: [early2, late2], method: 'FIFO' }).positions))).toBe('40');
  });
});
