import { describe, expect, it } from 'vitest';
import { buildDashboard } from '@/features/dashboard/model';
import type { StatementDoc } from '@/features/dashboard/pnlModel';
import {
  boxOf,
  buildBalance,
  buildBridge,
  buildDividends,
  buildIdentity,
  buildTurnover,
} from '@/features/dashboard/wealthModel';
import type { Dividend } from '@/domain/tax/types';
import type { Transaction } from '@/domain/types';
import { tx } from './domain.helpers';

const trades = [
  tx({
    date: '2025-01-02',
    type: 'BUY',
    symbol: 'AAPL',
    units: '10',
    gross: ['1000.00', '33000.00'],
    fee: ['1.00', '33.00'],
  }),
  tx({ date: '2025-02-03', type: 'BUY', symbol: 'MSFT', units: '2', gross: ['800.00', '27200.00'] }),
  tx({
    date: '2025-03-03',
    type: 'SEL',
    symbol: 'AAPL',
    units: '5',
    gross: ['600.00', '19800.00'],
    fee: ['1.00', '33.00'],
  }),
];
const statement = (
  asOf: string,
  extra: Partial<NonNullable<StatementDoc['statement']>> = {},
): Partial<StatementDoc> => ({
  docType: 'OFFSHORE_MONTHLY_STATEMENT',
  statement: { asOf, dividendsToDateUSD: '0', dividendsToDateTHB: '0', fxBot: '34', ...extra },
});
const thb = (t: Transaction) => Number(t.total.thb ?? 0);
const dividend = (payDate: string, symbol: string, grossUSD: string, whtUSD: string, fxAtPay?: string): Dividend => ({
  id: `${payDate}-${symbol}`,
  symbol,
  payDate,
  grossUSD,
  whtUSD,
  whtRate: '0.15',
  netUSD: String(Number(grossUSD) - Number(whtUSD)),
  ...(fxAtPay ? { fxAtPay } : {}),
});

describe('#1 bridge', () => {
  const pnl = {
    sells: [{ txId: 's', symbol: 'AAPL', date: '2025-03-03', days: 60, cost: 16516.5, gain: 3250.5, returnPct: null }],
    held: [
      {
        symbol: 'AAPL',
        value: 22100,
        cost: 16516.5,
        returnPct: null,
        priceSource: 'STATEMENT' as const,
        priceAsOf: '2025-03-31',
      },
      {
        symbol: 'MSFT',
        value: 25840,
        cost: 27200,
        returnPct: null,
        priceSource: 'STATEMENT' as const,
        priceAsOf: '2025-03-31',
      },
    ],
  };

  it('adds up from money in to value held, then dividends, with no opening bar when every lot is in the period', () => {
    const b = buildBridge({
      trades,
      amount: thb,
      currency: 'THB',
      pnl,
      dividends: { total: { gross: 100, wht: 15, net: 85 } },
    })!;
    expect(b.steps.map((s) => s.key)).toEqual([
      'bought',
      'sold',
      'realized',
      'unrealized',
      'held',
      'divGross',
      'wht',
      'total',
    ]);
    const v = Object.fromEntries(b.steps.map((s) => [s.key, s.value]));
    expect(v.bought).toBeCloseTo(60233, 6);
    expect(v.sold).toBeCloseTo(-19767, 6);
    expect(v.realized).toBeCloseTo(3250.5, 6);
    expect(v.unrealized).toBeCloseTo(22100 - 16516.5 + 25840 - 27200, 6);
    expect(v.held).toBe(47940);
    expect(v.total).toBe(47940 + 85);
    // Deltas between subtotals add up exactly.
    expect(v.bought! + v.sold! + v.realized! + v.unrealized!).toBeCloseTo(v.held!, 6);
    expect(b.fees).toBe(66);
  });

  it('shows an opening bar for lots bought before the period and leaves dividends out when there are none', () => {
    const b = buildBridge({
      trades: [trades[2]!],
      amount: thb,
      currency: 'THB',
      pnl,
      dividends: { total: { gross: 0, wht: 0, net: 0 } },
    })!;
    expect(b.steps[0]!.key).toBe('opening');
    expect(b.steps.at(-1)!.key).toBe('held');
    expect(b.steps.filter((s) => !s.total).reduce((s, x) => s + x.value, 0)).toBeCloseTo(47940, 6);
  });

  it('is null with nothing bought, sold or held', () => {
    expect(
      buildBridge({
        trades: [],
        amount: thb,
        currency: 'THB',
        pnl: { sells: [], held: [] },
        dividends: { total: { gross: 0, wht: 0, net: 0 } },
      }),
    ).toBeNull();
  });
});

describe('#2 dividends', () => {
  const base = {
    docs: [],
    currency: 'USD' as const,
    fallbackFx: 35,
    to: '2025-12-31',
    symbols: [],
    costHeld: new Map([['KO', 1000]]),
  };

  it('drops THB rows it cannot convert instead of counting them as 0', () => {
    const d = buildDividends({
      ...base,
      currency: 'THB',
      fallbackFx: null,
      manual: [dividend('2025-01-15', 'KO', '10', '1.5'), dividend('2025-03-15', 'KO', '10', '1.5', '34')],
    });
    expect(d.months).toEqual(['2025-03']);
    expect(d.total.gross).toBeCloseTo(340, 9);
  });

  it('sums gross, withholding and net per month with a cumulative net line and yield on cost', () => {
    const d = buildDividends({
      ...base,
      manual: [
        dividend('2025-01-15', 'KO', '10', '1.5'),
        dividend('2025-03-15', 'KO', '10', '1.5'),
        dividend('2025-03-20', 'T', '4', '0.6'),
      ],
    });
    expect(d.months).toEqual(['2025-01', '2025-02', '2025-03']);
    expect(d.gross).toEqual([10, 0, 14]);
    expect(d.wht[2]).toBeCloseTo(2.1, 12);
    expect(d.cumulative.at(-1)).toBeCloseTo(20.4, 12);
    expect(d.total.gross).toBe(24);
    expect(d.estimated).toBe(false);
    expect(d.ttmYield).toBeCloseTo(24 / 1000, 12);
    expect(d.bySymbol).toEqual([
      { symbol: 'KO', gross: 20, yieldOnCost: 0.02 },
      { symbol: 'T', gross: 4, yieldOnCost: null },
    ]);
  });

  it('converts to THB at the pay-date rate, else the fallback', () => {
    const d = buildDividends({
      ...base,
      currency: 'THB',
      manual: [dividend('2025-01-15', 'KO', '10', '1.5', '34'), dividend('2025-02-15', 'KO', '10', '1.5')],
    });
    expect(d.gross).toEqual([340, 350]);
  });

  it('adds statement estimates (no ticker) unless a ticker filter is on, and keeps the period', () => {
    const docs = [
      statement('2025-01-31', { dividendsToDateUSD: '0' }),
      statement('2025-02-28', { dividendsToDateUSD: '20' }),
    ];
    const all = buildDividends({ ...base, docs, manual: [] });
    expect(all.total.gross).toBe(20);
    expect(all.total.wht).toBe(3);
    expect(all.estimated).toBe(true);
    expect(buildDividends({ ...base, docs, manual: [], symbols: ['KO'] }).months).toEqual([]);
    expect(buildDividends({ ...base, docs, manual: [], from: '2025-03-01' }).months).toEqual([]);
  });
});

describe('#3 balance sheet', () => {
  const series = [
    { date: '2025-01-02', investedTHB: '33033', investedCcy: '1001' },
    { date: '2025-03-03', investedTHB: '40000', investedCcy: '1200' },
  ];
  const docs = [
    statement('2025-02-28', { totalUSD: '1500', cashUSD: '100' }),
    statement('2025-02-28', { totalUSD: '9999', cashUSD: '1' }), // a re-sent copy: the first one wins
    statement('2025-01-31', { totalUSD: '1100', cashUSD: '50', fxBot: '33' }),
    statement('2024-12-31', { totalUSD: '10' }),
    { ...statement('2025-03-31', { totalUSD: '1' }), ignoredAt: '2025-04-01' } as Partial<StatementDoc>,
  ];

  it('splits each statement into holdings and cash, with net capital as of that date', () => {
    const b = buildBalance(docs, series, 'USD', '2025-01-01', '2025-12-31');
    expect(b.dates).toEqual(['2025-01-31', '2025-02-28']);
    expect(b.holdings).toEqual([1050, 1400]);
    expect(b.cash).toEqual([50, 100]);
    expect(b.capital).toEqual([1001, 1001]);
  });

  it('converts at the statement BOT rate in THB and skips statements without one', () => {
    const b = buildBalance(
      [...docs, statement('2025-04-30', { totalUSD: '10', fxBot: undefined } as never)],
      series,
      'THB',
      undefined,
      '2025-12-31',
    );
    expect(b.dates).toEqual(['2024-12-31', '2025-01-31', '2025-02-28']);
    expect(b.holdings[1]).toBe(1050 * 33);
    expect(b.capital[0]).toBeNull();
  });
});

describe('#8 identity', () => {
  const sell = (gain: number, days: number) => ({
    txId: `${gain}${days}`,
    symbol: 'A',
    date: '2025-01-01',
    days,
    cost: 100,
    gain,
    returnPct: null,
  });

  it('reports win rate, payoff, profit factor and holding days of winners vs losers', () => {
    const id = buildIdentity([sell(30, 10), sell(10, 20), sell(-20, 100), sell(0, 5)]);
    expect(id.sells).toBe(4);
    expect(id.wins).toBe(2);
    expect(id.winRate).toBe(0.5);
    expect(id.avgWin).toBe(20);
    expect(id.avgLoss).toBe(20);
    expect(id.payoff).toBe(1);
    expect(id.profitFactor).toBe(2);
    expect(id.hold.winners).toEqual([10, 12.5, 15, 17.5, 20]);
    expect(id.hold.losers).toEqual([100, 100, 100, 100, 100]);
  });

  it('is empty-safe', () => {
    const id = buildIdentity([]);
    expect([id.winRate, id.payoff, id.profitFactor, id.hold.winners]).toEqual([null, null, null, null]);
  });

  it('boxOf interpolates quartiles', () => {
    expect(boxOf([1, 2, 3, 4])).toEqual([1, 1.75, 2.5, 3.25, 4]);
  });

  it('turnover is sales over the average month-end capital of the year', () => {
    const series = [{ date: '2025-01-02', investedTHB: '1200', investedCcy: '0' }];
    const t = buildTurnover(trades, thb, series, 'THB', '2025-03-31');
    expect(t.years).toEqual([2025]);
    expect(t.sold).toEqual([19767]);
    // Jan, Feb, Mar month ends (later months are after `to`).
    expect(t.capital).toEqual([1200]);
    expect(t.ratio[0]).toBeCloseTo(19767 / 1200, 12);
  });

  it('turnover averages only the month-ends after the first trade', () => {
    // First trade in November: Jan–Oct month-ends have no capital yet and must not count as 0.
    const late = [
      tx({ date: '2024-11-05', type: 'BUY', symbol: 'AAPL', units: '10', gross: ['3000.00', '100000.00'] }),
      tx({ date: '2024-12-02', type: 'SEL', symbol: 'AAPL', units: '5', gross: ['1500.00', '50000.00'] }),
    ];
    const series = [{ date: '2024-11-05', investedTHB: '100000', investedCcy: '3000' }];
    const t = buildTurnover(late, thb, series, 'THB', '2024-12-31');
    expect(t.capital).toEqual([100000]);
    expect(t.ratio[0]).toBeCloseTo(0.5, 12);
  });
});

describe('dashboard model wiring', () => {
  it('fills the new sections from trades, statements and dividend records', () => {
    const docs = [
      statement('2025-03-31', {
        totalUSD: '1500',
        cashUSD: '100',
        dividendsToDateUSD: '0',
        holdings: [
          { symbol: 'AAPL', shares: '5', avgCostUSD: '100', priceUSD: '130' },
          { symbol: 'MSFT', shares: '2', avgCostUSD: '400', priceUSD: '380' },
        ],
      }),
    ];
    const m = buildDashboard(
      trades,
      docs,
      { symbols: [], market: 'OFFSHORE', currency: 'THB' },
      '2025-04-10',
      undefined,
      {},
      undefined,
      [dividend('2025-03-15', 'MSFT', '10', '1.5', '34')],
    );
    expect(m.dividends.total.gross).toBe(340);
    expect(m.bridge!.steps.at(-1)).toEqual({ key: 'total', value: expect.any(Number), total: true });
    const held = m.bridge!.steps.find((s) => s.key === 'held')!.value;
    expect(held).toBeCloseTo(
      m.pnl.held.reduce((s, h) => s + h.value, 0),
      6,
    );
    expect(m.balance.dates).toEqual(['2025-03-31']);
    expect(m.balance.cash).toEqual([3400]);
    expect(m.identity.sells).toBe(1);
    expect(m.turnover.years).toEqual([2025]);
  });

  it('leaves dividends and the balance sheet empty for the Thai market', () => {
    const th = [
      tx({ date: '2025-01-02', type: 'BUY', symbol: 'PTT', units: '100', gross: ['3400.00', '3400.00'], market: 'TH' }),
    ];
    const m = buildDashboard(
      th,
      [statement('2025-03-31', { totalUSD: '1' })],
      { symbols: [], market: 'TH', currency: 'THB' },
      '2025-04-10',
      undefined,
      {},
      undefined,
      [dividend('2025-03-15', 'KO', '10', '1.5')],
    );
    expect(m.dividends.months).toEqual([]);
    expect(m.balance.dates).toEqual([]);
  });
});
