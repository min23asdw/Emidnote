import { describe, expect, it } from 'vitest';
import { buildCashFlow, buildRemit } from '@/features/dashboard/cashModel';
import type { TaxDigest } from '@/features/dashboard/taxDigest';
import type { CashMovement } from '@/domain/tax/types';
import type { Transaction } from '@/domain/types';
import { tx } from './domain.helpers';

const move = (
  date: string,
  kind: CashMovement['kind'],
  usd: string,
  extra: Partial<CashMovement> = {},
): CashMovement => ({
  id: `${date}-${kind}`,
  date,
  kind,
  amountUSD: usd,
  fx: '35',
  isRemittanceToThailand: false,
  source: 'MANUAL',
  ...extra,
});
const usd = (t: Transaction) => Number(t.total.ccy);

describe('monthly cash flow', () => {
  const trades = [
    tx({ date: '2025-01-10', type: 'BUY', units: '1', gross: ['500.00', '17500.00'] }),
    tx({ date: '2025-03-10', type: 'SEL', units: '1', gross: ['300.00', '10500.00'] }),
  ];
  const movements = [
    move('2025-01-02', 'THB_TO_USD', '1000'),
    move('2025-02-02', 'WITHDRAW_USD', '50'),
    move('2025-03-20', 'USD_TO_THB', '200', { isRemittanceToThailand: true }),
    move('2025-03-21', 'USD_TO_THB', '20'),
    move('2025-03-22', 'DEPOSIT_THB', '999'),
  ];
  const m = buildCashFlow({
    trades,
    amount: usd,
    currency: 'USD',
    movements,
    dividends: { months: ['2025-02'], net: [8.5] },
    balance: { dates: ['2025-01-31', '2025-03-31'], cash: [500, 1000], holdings: [500, 0] },
    fallbackFx: null,
  });

  it('covers every month from the first to the last flow, in as positive and out as negative', () => {
    expect(m.months).toEqual(['2025-01', '2025-02', '2025-03']);
    expect(m.deposits).toEqual([1000, 0, 0]);
    expect(m.sales).toEqual([0, 0, 300]);
    expect(m.dividends).toEqual([0, 8.5, 0]);
    expect(m.buys).toEqual([-500, 0, 0]);
    // a USD→THB transfer that is not a remittance (and WITHDRAW_USD) is a withdrawal; THB-side rows are ignored
    expect(m.withdrawals).toEqual([0, -50, -20]);
    expect(m.remitted).toEqual([0, 0, -200]);
    expect(m.hasMovements).toBe(true);
  });

  it('idle cash = cash ÷ (cash + holdings) at the month’s statement', () => {
    expect(m.idle).toEqual([0.5, null, 1]);
  });

  it('converts movements to THB with their own rate, else the fallback', () => {
    const noFx: CashMovement = {
      id: 'nofx',
      date: '2025-01-03',
      kind: 'DEPOSIT_USD',
      amountUSD: '10',
      isRemittanceToThailand: false,
      source: 'MANUAL',
    };
    const r = buildCashFlow({
      trades: [],
      amount: usd,
      currency: 'THB',
      movements: [move('2025-01-02', 'THB_TO_USD', '10'), noFx],
      dividends: { months: [], net: [] },
      balance: { dates: [], cash: [], holdings: [] },
      fallbackFx: 30,
    });
    expect(r.deposits).toEqual([350 + 300]);
  });

  it('is empty with nothing at all', () => {
    const r = buildCashFlow({
      trades: [],
      amount: usd,
      currency: 'USD',
      movements: [],
      dividends: { months: [], net: [] },
      balance: { dates: [], cash: [], holdings: [] },
      fallbackFx: null,
    });
    expect(r.months).toEqual([]);
    expect(r.hasMovements).toBe(false);
  });
});

describe('remitted vs still abroad', () => {
  const digest: TaxDigest = {
    years: [],
    remits: [
      { date: '2025-01-15', kind: 'PRINCIPAL', usd: 100, thb: 3500 },
      { date: '2025-01-15', kind: 'GAIN', usd: 10, thb: 350 },
      { date: '2025-03-01', kind: 'GAIN', usd: 20, thb: 680 },
      { date: '2026-01-01', kind: 'DIV', usd: 5, thb: 170 },
    ],
    abroadUSD: { exempt: 400, income: 100 },
    fx: 34,
    latentTaxTHB: 1200,
  };

  it('cumulates each pool per month up to the period end', () => {
    const r = buildRemit(digest, 'USD', '2025-12-31');
    expect(r.months).toEqual(['2025-01', '2025-02', '2025-03']);
    expect(r.pools).toEqual([
      { kind: 'PRINCIPAL', data: [100, 100, 100] },
      { kind: 'GAIN', data: [10, 10, 30] },
    ]);
    expect(r.abroad).toEqual({ exempt: 400, income: 100 });
    expect(r.latentTax).toBeCloseTo(1200 / 34);
    expect(r.latentTaxTHB).toBe(1200);
  });

  it('THB uses the amounts valued on the remittance day and the default rate for what is abroad', () => {
    const r = buildRemit(digest, 'THB', '2026-12-31');
    expect(r.pools.find((p) => p.kind === 'DIV')!.data.at(-1)).toBe(170);
    expect(r.abroad).toEqual({ exempt: 400 * 34, income: 100 * 34 });
    expect(r.latentTax).toBe(1200);
  });

  it('is empty without a tax digest', () => {
    const r = buildRemit(null, 'THB', '2026-12-31');
    expect(r.months).toEqual([]);
    expect(r.abroad).toBeNull();
    expect(r.latentTax).toBeNull();
  });
});
