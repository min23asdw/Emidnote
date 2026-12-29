import { describe, expect, it } from 'vitest';
import { runLedger } from '@/domain/lots';
import { buildPnl, type StatementDoc } from '@/features/dashboard/pnlModel';
import { buildDashboard } from '@/features/dashboard/model';
import { sampleTransactions } from '@/features/dashboard/sample';
import { tx } from './domain.helpers';

const trades = [
  tx({ date: '2025-01-02', type: 'BUY', symbol: 'AAPL', units: '10', gross: ['1000.00', '33000.00'] }),
  tx({ date: '2025-02-03', type: 'BUY', symbol: 'MSFT', units: '2', gross: ['800.00', '27200.00'] }),
  tx({ date: '2025-03-03', type: 'SEL', symbol: 'AAPL', units: '5', gross: ['600.00', '19800.00'] }),
];
const statement: Partial<StatementDoc> = {
  docType: 'OFFSHORE_MONTHLY_STATEMENT',
  statement: {
    asOf: '2025-03-31',
    dividendsToDateUSD: '0',
    dividendsToDateTHB: '0',
    fxBot: '34',
    holdings: [
      { symbol: 'AAPL', shares: '5', avgCostUSD: '100', priceUSD: '130' },
      { symbol: 'MSFT', shares: '2', avgCostUSD: '400', priceUSD: '380' },
    ],
  },
};
const months = ['2025-01', '2025-02', '2025-03'];
const base = {
  ledger: runLedger({ transactions: trades, method: 'FIFO' }),
  trades,
  currency: 'THB' as const,
  months,
  asOf: '2025-04-10',
  sectorFor: {},
};

describe('offline P&L charts', () => {
  const p = buildPnl({ ...base, docs: [statement] });

  it('folds each sale into one point with its FIFO holding period and return', () => {
    expect(p.sells).toEqual([
      { txId: trades[2]!.id, symbol: 'AAPL', date: '2025-03-03', days: 60, cost: 16500, gain: 3300, returnPct: 0.2 },
    ]);
    expect(p.holdBuckets.find((b) => b.key === 'quarter')).toEqual({ key: 'quarter', count: 1, wins: 1, gain: 3300 });
    expect(p.monthlyRealized.gain).toEqual([0, 0, 3300]);
    expect(p.activity).toEqual({ months, buys: [1, 1, 0], sells: [0, 0, 1] });
  });

  it('values holdings at the statement price and rate, return in USD', () => {
    expect(p.prices).toEqual({ statement: 2, lastTrade: 0, market: 0, statementAsOf: '2025-03-31', marketAsOf: null });
    expect(p.held.map((h) => [h.symbol, h.value, h.returnPct])).toEqual([
      ['AAPL', 22100, 0.3],
      ['MSFT', 25840, -0.05],
    ]);
    expect(p.tickers.map((x) => [x.symbol, x.realized, x.unrealized, x.total])).toEqual([
      ['AAPL', 3300, 5600, 8900],
      ['MSFT', 0, -1360, -1360],
    ]);
  });

  it('groups by sector: return on money bought, weight by value held', () => {
    const tech = p.themes.find((x) => x.name === 'Technology')!;
    expect(tech.bought).toBe(60200);
    expect(tech.total).toBe(7540);
    expect(tech.returnPct).toBeCloseTo(7540 / 60200, 10);
    expect(tech.value).toBe(47940);
  });

  it('sets money put into each ticker against sales plus value held now, largest buys first', () => {
    expect(p.capital).toEqual([
      { symbol: 'AAPL', bought: 33000, proceeds: 19800, valueNow: 22100 },
      { symbol: 'MSFT', bought: 27200, proceeds: 0, valueNow: 25840 },
    ]);
  });

  it('counts a ticker sold out as worth nothing now, and leaves out one held without a known value', () => {
    const sold = [
      ...trades,
      tx({ date: '2025-03-10', type: 'SEL', symbol: 'MSFT', units: '2', gross: ['900.00', '30600.00'] }),
    ];
    const noFx = buildPnl({
      ...base,
      ledger: runLedger({ transactions: sold, method: 'FIFO' }),
      trades: sold,
      docs: [],
    });
    expect(noFx.capital.find((x) => x.symbol === 'MSFT')).toEqual({
      symbol: 'MSFT',
      bought: 27200,
      proceeds: 30600,
      valueNow: 0,
    });
  });

  it('ignores a statement after the period, or older than an own trade, and falls back to the last trade price', () => {
    const early = buildPnl({ ...base, docs: [statement], asOf: '2025-03-15' });
    expect(early.prices).toEqual({ statement: 0, lastTrade: 2, market: 0, statementAsOf: null, marketAsOf: null });
    expect(early.held.find((h) => h.symbol === 'AAPL')!.returnPct).toBeCloseTo(0.2, 10);
  });

  it('counts sales from the period start only', () => {
    expect(buildPnl({ ...base, docs: [], from: '2025-03-04' }).sells).toEqual([]);
  });

  it('is part of the dashboard model, with every sale accounted for', () => {
    const sample = sampleTransactions('2026-10-04');
    const m = buildDashboard(sample, [], { symbols: [], market: 'OFFSHORE', currency: 'THB' }, '2026-10-04');
    const sales = sample.filter((t) => t.type === 'SEL').length;
    expect(m.pnl.sells.length).toBe(sales);
    expect(m.pnl.holdBuckets.reduce((s, b) => s + b.count, 0)).toBe(sales);
    expect(m.pnl.activity.sells.reduce((s, n) => s + n, 0)).toBe(sales);
    const realized = m.pnl.tickers.reduce((s, x) => s + x.realized, 0);
    expect(m.pnl.monthlyRealized.gain.reduce((s, g) => s + g, 0)).toBeCloseTo(realized, 4);
  });
});

describe('market prices fetched on the Experimental page', () => {
  const week = (rows: [string, number][], fetchedOn = '2025-04-09') => ({ fetchedOn, rows });
  const market = {
    stocks: {
      AAPL: week([
        ['2025-03-31', 140],
        ['2025-04-07', 150],
      ]),
    },
    fx: week([['2025-04-07', 35]]),
  };

  it('uses a weekly close newer than the statement, with the newer rate, and says so', () => {
    const p = buildPnl({ ...base, docs: [statement], market });
    expect(p.prices).toEqual({
      statement: 1,
      lastTrade: 0,
      market: 1,
      statementAsOf: '2025-03-31',
      marketAsOf: '2025-04-09',
    });
    const held = Object.fromEntries(p.held.map((h) => [h.symbol, [h.value, h.priceSource]]));
    // the current week's close is dated by the fetch day, not the week's Friday
    expect(held.AAPL).toEqual([5 * 150 * 35, 'MARKET']);
    expect(held.MSFT).toEqual([2 * 380 * 35, 'STATEMENT']);
  });

  it('takes only weeks closed by the period end; the rate then stays the statement one', () => {
    const p = buildPnl({ ...base, docs: [statement], market, asOf: '2025-04-05' });
    expect(p.prices.marketAsOf).toBe('2025-04-04');
    expect(p.held.find((h) => h.symbol === 'AAPL')!.value).toBe(5 * 140 * 34);
  });

  it('keeps the statement when the fetched close is older', () => {
    const old = { stocks: { AAPL: week([['2025-03-17', 120]]) } };
    const p = buildPnl({ ...base, docs: [statement], market: old });
    expect(p.prices).toMatchObject({ statement: 2, market: 0, marketAsOf: null });
  });
});

describe('asset allocation by type', () => {
  it('classifies each holding: option, Thai stock, ETF/fund, foreign stock', async () => {
    const { assetTypeOf } = await import('@/features/dashboard/assetType');
    expect(assetTypeOf({ symbol: 'AAPL', market: 'OFFSHORE', instrument: 'OPTION' }, 'Technology')).toBe('OPTION');
    expect(assetTypeOf({ symbol: 'PTT', market: 'TH', instrument: 'STOCK' }, 'Unknown')).toBe('TH_STOCK');
    expect(assetTypeOf({ symbol: 'SPY', market: 'OFFSHORE', instrument: 'STOCK' }, 'Fund')).toBe('FUND');
    expect(assetTypeOf({ symbol: 'AAPL', market: 'OFFSHORE', instrument: 'STOCK' }, 'Technology')).toBe('STOCK');
  });

  it('weights holdings by value per asset type', () => {
    const withEtf = [
      ...trades,
      tx({ date: '2025-03-05', type: 'BUY', symbol: 'SPY', units: '1', gross: ['500.00', '17000.00'] }),
    ];
    const p = buildPnl({
      ...base,
      trades: withEtf,
      ledger: runLedger({ transactions: withEtf, method: 'FIFO' }),
      docs: [],
      asOf: '2025-03-15',
    });
    const byType = Object.fromEntries(p.assetTypes.map((a) => [a.name, a.value]));
    const stockValue = p.held.filter((h) => h.symbol !== 'SPY').reduce((s, h) => s + h.value, 0);
    expect(byType).toEqual({ STOCK: stockValue, FUND: p.held.find((h) => h.symbol === 'SPY')!.value });
    expect(p.assetTypes[0]!.name).toBe('STOCK'); // biggest first
  });
});

describe('a held stock that split after its last price', () => {
  // FAKEQ: 10 bought for 840 (84 each); on 2025-03-10 it split 3-for-1 (30 shares); the only statement is from 2025-02-28.
  const bought = [tx({ date: '2025-01-10', type: 'BUY', symbol: 'FAKEQ', units: '10', gross: ['840.00', '27720.00'] })];
  const ledger = runLedger({
    transactions: bought,
    method: 'FIFO',
    splits: [{ market: 'OFFSHORE', symbol: 'FAKEQ', date: '2025-03-10', ratio: '3' }],
  });
  const stmt = (asOf: string, price: string): Partial<StatementDoc> => ({
    docType: 'OFFSHORE_MONTHLY_STATEMENT',
    statement: {
      asOf,
      dividendsToDateUSD: '0',
      dividendsToDateTHB: '0',
      fxBot: '33',
      holdings: [{ symbol: 'FAKEQ', shares: '10', avgCostUSD: '84', priceUSD: price }],
    },
  });
  const model = (docs: Partial<StatementDoc>[]) =>
    buildPnl({ ledger, trades: bought, docs, currency: 'USD', months: ['2025-01'], asOf: '2025-04-10', sectorFor: {} });

  it("values a pre-split statement price in today's shares: 90 per old share is 30 per new, 30 shares = 900", () => {
    const m = model([stmt('2025-02-28', '90')]);
    expect(m.held[0]!.value).toBeCloseTo(900, 6);
    expect(m.held[0]!.returnPct).toBeCloseTo(900 / 840 - 1, 6);
    expect(m.splitHeld).toEqual(['FAKEQ']);
  });

  it('a statement after the split is used as printed', () => {
    expect(model([stmt('2025-03-31', '31')]).held[0]!.value).toBeCloseTo(930, 6);
  });

  it('with no statement the last own price follows the shares: no phantom gain of 3x', () => {
    const m = model([]);
    expect(m.held[0]!.value).toBeCloseTo(840, 6);
    expect(m.held[0]!.returnPct).toBeCloseTo(0, 6);
  });

  it('a stock that never split has no note', () => {
    expect(buildPnl({ ...base, docs: [statement] }).splitHeld).toEqual([]);
  });
});
