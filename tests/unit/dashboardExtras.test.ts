import { describe, expect, it } from 'vitest';
import { buildDashboard, type DashFilters } from '@/features/dashboard/model';
import type { CashMovement } from '@/domain/tax/types';
import type { TaxDigest } from '@/features/dashboard/taxDigest';
import { tx } from './domain.helpers';

/** The six statement / profile sections through buildDashboard (same four trades as dashboard.exact.test.ts). */
const TODAY = '2026-03-10';
const ALL: DashFilters = { symbols: [], market: 'OFFSHORE', currency: 'THB' };
const trades = [
  tx({
    id: 'a1',
    date: '2026-01-05',
    type: 'BUY',
    symbol: 'AAA',
    units: '2',
    gross: ['100.00', '3400.00'],
    fee: ['1.00', '34.00'],
  }),
  tx({
    id: 'a2',
    date: '2026-01-19',
    type: 'BUY',
    symbol: 'AAA',
    units: '1',
    gross: ['60.00', '2040.00'],
    fee: ['0.50', '17.00'],
  }),
  tx({
    id: 'b1',
    date: '2026-02-02',
    type: 'BUY',
    symbol: 'BBB',
    units: '1',
    gross: ['50.00', '1800.00'],
    fee: ['0.50', '18.00'],
  }),
  tx({
    id: 'a3',
    date: '2026-02-16',
    type: 'SEL',
    symbol: 'AAA',
    units: '1',
    gross: ['70.00', '2450.00'],
    fee: ['0.50', '17.50'],
  }),
];
const deposit: CashMovement = {
  id: 'd1',
  date: '2026-01-02',
  kind: 'THB_TO_USD',
  amountUSD: '200.00',
  amountTHB: '6800.00',
  fx: '34',
  isRemittanceToThailand: false,
  source: 'MANUAL',
};
const digest: TaxDigest = {
  years: [{ year: 2026, thaiTaxTHB: 100, fx: 34 }],
  remits: [{ date: '2026-02-20', kind: 'PRINCIPAL', usd: 10, thb: 340 }],
  abroadUSD: { exempt: 100, income: 20 },
  fx: 34,
  latentTaxTHB: 50,
};

describe('dashboard extras', () => {
  const m = buildDashboard(trades, [], ALL, TODAY, undefined, {}, undefined, [], { movements: [deposit], tax: digest });

  it('builds the yearly income statement net of fees (shown only as a reference) and the Thai tax', () => {
    // FIFO: 1 AAA at 3434/2 = 1717 cost, 2432.50 proceeds -> 715.50; fees 34+17+18+17.50 = 86.50.
    expect(m.income.years).toEqual([
      expect.objectContaining({ year: 2026, gain: 715.5, fees: 86.5, thaiTax: 100, net: 715.5 - 100 }),
    ]);
    expect(m.income.taxKnown).toBe(true);
    expect(m.costDrag.total).toEqual([86.5 + 100]);
  });

  it('shows the deposit in the cash flow and the remittance pools', () => {
    expect(m.cashFlow.hasMovements).toBe(true);
    expect(m.cashFlow.deposits.reduce((a, b) => a + b, 0)).toBe(6800);
    expect(m.remit.pools.find((p) => p.kind === 'PRINCIPAL')?.data.at(-1)).toBe(340);
    expect(m.remit.latentTax).toBe(50);
  });

  it('counts the disposition on the sale day (BBB held below its cost)', () => {
    expect(m.disposition).toMatchObject({ rg: 1, rl: 0, pg: 0, pl: 1, pgr: 1, plr: 0, days: 1 });
    expect(m.profile.metrics.find((x) => x.key === 'disposition')?.value).toBe(1);
  });

  it('drops the account-wide figures with a ticker filter or the Thai market', () => {
    const one = buildDashboard(trades, [], { ...ALL, symbols: ['AAA'] }, TODAY, undefined, {}, undefined, [], {
      movements: [deposit],
      tax: digest,
    });
    expect(one.income.taxKnown).toBe(false);
    expect(one.cashFlow.hasMovements).toBe(false);
    // the remittance pools and money abroad are account-wide too
    expect(one.remit.months).toEqual([]);
    expect(one.remit.abroad).toBeNull();
    expect(one.remit.filtered).toBe(true);
    expect(m.remit.filtered).toBe(false);
    const th = buildDashboard(trades, [], { ...ALL, market: 'TH' }, TODAY, undefined, {}, undefined, [], {
      movements: [deposit],
      tax: digest,
    });
    expect(th.income.years).toEqual([]);
    expect(th.remit.months).toEqual([]);
    expect(th.remit.abroad).toBeNull();
  });

  it('works without the extra input (sample mode)', () => {
    const s = buildDashboard(trades, [], ALL, TODAY);
    expect(s.income.taxKnown).toBe(false);
    expect(s.remit.abroad).toBeNull();
  });
});
