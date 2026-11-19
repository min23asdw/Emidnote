import { describe, expect, it } from 'vitest';
import { runLedger } from '@/domain/lots';
import { buildDisposition, buildProfile, PROFILE_SCALES } from '@/features/dashboard/profileModel';
import { tx } from './domain.helpers';

// Three tickers. On 2025-03-01 AAPL is sold at a gain while MSFT sits at a paper loss and NVDA at a paper gain
// (valued at their last own trade price, spec §5.3). On 2025-04-01 MSFT is sold at a loss: AAPL is gone, NVDA is
// still at a paper gain.
const trades = [
  tx({ date: '2025-01-02', type: 'BUY', symbol: 'AAPL', units: '10', gross: ['1000.00', '35000.00'] }),
  tx({ date: '2025-01-03', type: 'BUY', symbol: 'MSFT', units: '10', gross: ['1000.00', '35000.00'] }),
  tx({ date: '2025-01-20', type: 'BUY', symbol: 'MSFT', units: '1', gross: ['85.00', '2975.00'] }),
  tx({ date: '2025-01-04', type: 'BUY', symbol: 'NVDA', units: '1', gross: ['100.00', '3500.00'] }),
  tx({ date: '2025-02-01', type: 'BUY', symbol: 'NVDA', units: '1', gross: ['200.00', '7000.00'] }),
  tx({ date: '2025-03-01', type: 'SEL', symbol: 'AAPL', units: '10', gross: ['1200.00', '42000.00'] }),
  tx({ date: '2025-04-01', type: 'SEL', symbol: 'MSFT', units: '11', gross: ['900.00', '31500.00'] }),
];
const ledger = runLedger({ transactions: trades, method: 'FIFO' });

describe('disposition effect (Odean 1998)', () => {
  it('counts realized lots and paper positions on each sale day', () => {
    const d = buildDisposition({ trades, splits: [], matches: ledger.matches });
    // realized, one per sale (day + ticker): AAPL gain; MSFT sells 2 lots at a loss (900/11 < 85 and < 100) = 1 RL
    expect(d.rg).toBe(1);
    expect(d.rl).toBe(1);
    // paper: day 1 MSFT loss (last price 85 < avg 98.6) + NVDA gain (200 > 150); day 2 NVDA gain
    expect(d.pg).toBe(2);
    expect(d.pl).toBe(1);
    expect(d.pgr).toBeCloseTo(1 / 3);
    expect(d.plr).toBeCloseTo(1 / 2);
    expect(d.days).toBe(2);
  });

  it('only counts sale days from the period start', () => {
    const d = buildDisposition({ trades, splits: [], matches: ledger.matches, from: '2025-03-15' });
    expect([d.rg, d.rl, d.pg, d.pl, d.days]).toEqual([0, 1, 1, 0, 1]);
  });

  it('a split rescales the last price so it is not read as a paper loss', () => {
    const t = [
      tx({ date: '2025-01-02', type: 'BUY', symbol: 'AAPL', units: '1', gross: ['100.00', '3500.00'] }),
      tx({ date: '2025-01-02', type: 'BUY', symbol: 'NVDA', units: '1', gross: ['1000.00', '35000.00'] }),
      tx({ date: '2025-03-01', type: 'SEL', symbol: 'AAPL', units: '1', gross: ['110.00', '3850.00'] }),
    ];
    const splits = [{ market: 'OFFSHORE' as const, symbol: 'NVDA', date: '2025-02-01', ratio: '10' }];
    const l = runLedger({ transactions: t, splits, method: 'FIFO' });
    const d = buildDisposition({ trades: t, splits, matches: l.matches });
    expect([d.pg, d.pl]).toEqual([0, 0]);
  });

  it('nets the lots of one sale: a gain lot and a bigger loss lot count as one RL', () => {
    const t = [
      tx({ date: '2025-01-02', type: 'BUY', symbol: 'AAPL', units: '1', gross: ['100.00', '3500.00'] }),
      tx({ date: '2025-01-03', type: 'BUY', symbol: 'AAPL', units: '1', gross: ['200.00', '7000.00'] }),
      tx({ date: '2025-03-01', type: 'SEL', symbol: 'AAPL', units: '2', gross: ['240.00', '8400.00'] }),
    ];
    const l = runLedger({ transactions: t, method: 'FIFO' });
    const d = buildDisposition({ trades: t, splits: [], matches: l.matches });
    expect([d.rg, d.rl]).toEqual([0, 1]);
  });

  it('a sale whose lots net to zero is neither RG nor RL', () => {
    const t = [
      tx({ date: '2025-01-02', type: 'BUY', symbol: 'AAPL', units: '1', gross: ['100.00', '3500.00'] }),
      tx({ date: '2025-01-03', type: 'BUY', symbol: 'AAPL', units: '1', gross: ['140.00', '4900.00'] }),
      tx({ date: '2025-03-01', type: 'SEL', symbol: 'AAPL', units: '2', gross: ['240.00', '8400.00'] }),
    ];
    const l = runLedger({ transactions: t, method: 'FIFO' });
    const d = buildDisposition({ trades: t, splits: [], matches: l.matches });
    expect([d.rg, d.rl]).toEqual([0, 0]);
  });

  it('is null-safe with no sales', () => {
    const d = buildDisposition({ trades: trades.slice(0, 2), splits: [], matches: [] });
    expect(d).toEqual({ rg: 0, rl: 0, pg: 0, pl: 0, pgr: null, plr: null, days: 0 });
  });
});

describe('investor profile', () => {
  const base = {
    dca: [
      { symbol: 'A', buyDays: 3, cvGap: 0, cvAmount: 0, score: 90 },
      { symbol: 'B', buyDays: 1, cvGap: 0, cvAmount: 0, score: 50 },
    ],
    dbi: 75,
    turnover: [0.2, null, 0.4],
    holdDays: [3, 10, 20],
    effectiveN: 3,
    winRate: 0.5,
    disposition: { pgr: 0.5, plr: 0.1 },
  };

  it('scores each metric and reads tags from the reference ranges', () => {
    const p = buildProfile(base);
    const v = Object.fromEntries(p.metrics.map((m) => [m.key, m.value]));
    expect(v.dca).toBeCloseTo((90 * 3 + 50) / 4);
    expect(v.dbi).toBe(75);
    expect(v.turnover).toBeCloseTo(0.3);
    expect(v.hold).toBe(10);
    expect(v.effN).toBe(3);
    expect(v.winRate).toBe(0.5);
    expect(v.disposition).toBeCloseTo(0.4);
    expect(p.tags).toEqual(['dca.high', 'dbi.high', 'turnover.low', 'hold.low', 'effN.low', 'disposition.high']);
  });

  it('leaves out metrics with no data and gives them no tag', () => {
    const p = buildProfile({
      dca: [],
      dbi: null,
      turnover: [],
      holdDays: [],
      effectiveN: null,
      winRate: null,
      disposition: { pgr: null, plr: 0.2 },
    });
    expect(p.metrics.every((m) => m.value === null)).toBe(true);
    expect(p.tags).toEqual([]);
  });

  it('every scale has its bands inside its range', () => {
    for (const s of Object.values(PROFILE_SCALES)) {
      expect(s.min).toBeLessThan(s.bands[0]);
      expect(s.bands[0]).toBeLessThan(s.bands[1]);
      expect(s.bands[1]).toBeLessThan(s.max);
    }
  });
});
