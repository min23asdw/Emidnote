import { describe, expect, it } from 'vitest';
import { runLedger, type Position } from '@/domain/lots';
import { realizedSummary, unrealized } from '@/domain/pnl';
import { buyPricePercentiles, dipBuyIndex } from '@/domain/metrics';
import { tx } from './domain.helpers';

const pos = (over: Partial<Position>): Position =>
  ({
    market: 'OFFSHORE',
    symbol: 'AAPL',
    currency: 'USD',
    instrument: 'STOCK',
    units: '2',
    costBasisCcy: '200',
    costBasisTHB: '7000',
    buyCount: 1,
    lastPrice: '110',
    lastTradeDate: '2025-03-01',
    lastFx: null,
    ...over,
  }) as Position;

describe('QA fixes: pnl', () => {
  it('realizedSummary groups a large input fast and correctly', () => {
    const txs = [] as ReturnType<typeof tx>[];
    for (let i = 0; i < 3000; i++) {
      txs.push(tx({ id: `b${i}`, date: '2024-01-01', type: 'BUY', units: '1', gross: ['10', '350'] }));
      txs.push(tx({ id: `s${i}`, date: '2024-02-01', type: 'SEL', units: '1', gross: ['11', '385'] }));
    }
    const t0 = Date.now();
    const s = realizedSummary(runLedger({ transactions: txs, method: 'FIFO' }).matches);
    expect(s.total.matches).toBe(3000);
    expect(s.bySymbol).toHaveLength(1);
    // Generous: it runs beside ~120 other test files; it only has to catch an accidental quadratic blow-up.
    expect(Date.now() - t0).toBeLessThan(20_000);
  });

  it('offshore holding with no FX has unknown THB fields, not 0 / -100%', () => {
    const u = unrealized([pos({})])[0]!;
    expect(u.fx).toBeNull();
    expect(u.marketValueTHB).toBeNull();
    expect(u.unrealizedTHB).toBeNull();
    expect(u.unrealizedCcy).toBe('20');
  });

  it('prices keyed by market|symbol do not leak between a TH and an OFFSHORE ticker', () => {
    const th = pos({ market: 'TH', currency: 'THB', symbol: 'X', costBasisCcy: '20', costBasisTHB: '20' });
    const off = pos({ symbol: 'X', lastFx: '35' });
    const u = unrealized([th, off], { manual: { 'TH|X': '5', 'OFFSHORE|X': '300' } });
    expect(u.map((x) => x.price)).toEqual(['5', '300']);
    // symbol-only keys still work as a fallback
    expect(unrealized([off], { manual: { X: '9' } })[0]!.price).toBe('9');
  });
});

describe('QA fixes: metrics vs splits', () => {
  const buys = [
    tx({ id: 'a', date: '2024-01-01', type: 'BUY', units: '10', gross: ['1000', '35000'] }),
    tx({ id: 'b', date: '2024-03-01', type: 'BUY', units: '100', gross: ['1000', '35000'] }), // after 10:1 split
  ];
  const splits = [{ market: 'OFFSHORE' as const, symbol: 'AAPL', date: '2024-02-01', ratio: '10' }];

  it('dipBuyIndex does not read a 10:1 split as a 90% dip', () => {
    const raw = dipBuyIndex(buys);
    expect(raw.points[0]!.belowAvg).toBeGreaterThan(0.8);
    const adj = dipBuyIndex(buys, 0.02, splits);
    expect(adj.points[0]!.belowAvg).toBeCloseTo(0, 10);
    expect(adj.tickers[0]!.dipVsLast).toBe(0);
  });

  it('buyPricePercentiles compares split-adjusted prices', () => {
    expect(buyPricePercentiles(buys, splits).map((x) => x.percentile)).toEqual([0, 0]);
  });
});

describe('QA fixes: lots', () => {
  it('same-day ordering is a total order whatever the input order (mixed counter / non-counter ids)', () => {
    const base = { date: '2024-05-01', type: 'BUY' as const, units: '1', gross: ['10', '350'] as [string, string] };
    const A = { ...tx({ ...base, id: '3' }), orderId: '000001' };
    const B = { ...tx({ ...base, id: '2' }), orderId: 'manual' };
    const C = { ...tx({ ...base, id: '1' }), orderId: '000002' };
    const perms = [
      [A, B, C],
      [A, C, B],
      [B, A, C],
      [B, C, A],
      [C, A, B],
      [C, B, A],
    ];
    const orders = perms.map((p) => runLedger({ transactions: p, method: 'FIFO' }).lots.map((l) => l.openTxId));
    for (const o of orders) expect(o).toEqual(['3', '1', '2']);
  });

  it('unitsOpen is split-adjusted like unitsRemaining', () => {
    const r = runLedger({
      transactions: [tx({ id: 'a', date: '2024-01-01', type: 'BUY', units: '10', gross: ['1000', '35000'] })],
      method: 'FIFO',
      splits: [{ market: 'OFFSHORE', symbol: 'AAPL', date: '2024-02-01', ratio: '10' }],
    });
    expect(r.lots[0]!.unitsOpen).toBe('100');
    expect(r.lots[0]!.unitsRemaining).toBe('100');
  });
});
