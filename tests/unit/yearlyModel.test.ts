import { describe, expect, it } from 'vitest';
import { buildCostDrag, buildIncome, fxSpreadOf } from '@/features/dashboard/yearlyModel';
import type { TaxDigest } from '@/features/dashboard/taxDigest';
import type { CashMovement } from '@/domain/tax/types';
import type { Transaction } from '@/domain/types';
import { tx } from './domain.helpers';

const trades = [
  tx({
    date: '2024-03-01',
    type: 'BUY',
    symbol: 'AAPL',
    units: '10',
    gross: ['1000.00', '36000.00'],
    fee: ['1.00', '36.00'],
  }),
  tx({
    date: '2025-02-03',
    type: 'SEL',
    symbol: 'AAPL',
    units: '5',
    gross: ['600.00', '21000.00'],
    fee: ['2.00', '70.00'],
  }),
];
const thb = (t: Transaction) => Number(t.total.thb ?? 0);
const sells = [{ txId: 's', symbol: 'AAPL', date: '2025-02-03', days: 339, cost: 18018, gain: 2912, returnPct: null }];
const dividends = { months: ['2024-12', '2025-01'], gross: [100, 200], wht: [15, 30] };
const interest: CashMovement = {
  id: 'i1',
  date: '2025-06-30',
  kind: 'INTEREST',
  amountUSD: '2',
  fx: '35',
  isRemittanceToThailand: false,
  source: 'MANUAL',
};
const digest: TaxDigest = {
  years: [{ year: 2025, thaiTaxTHB: 500, fx: 34 }],
  remits: [],
  abroadUSD: { exempt: 0, income: 0 },
  fx: 34,
  latentTaxTHB: null,
};

describe('yearly income statement', () => {
  const m = buildIncome({
    trades,
    amount: thb,
    currency: 'THB',
    sells,
    dividends,
    movements: [interest],
    tax: digest,
    fallbackFx: 35,
  });

  it('keeps the trading result net of fees (they are inside it) and shows the year’s fees only as a reference', () => {
    const y24 = m.years.find((y) => y.year === 2024)!;
    // 2024: only the buy fee; no sale, so no trading result. The fee is not taken off the net a second time.
    expect(y24.fees).toBe(36);
    expect(y24.gain).toBe(0);
    expect(y24.loss).toBe(0);
    expect(y24.dividends).toBe(100);
    expect(y24.wht).toBe(15);
    expect(y24.net).toBeCloseTo(100 - 15);
    expect(y24.thaiTax).toBeNull();
  });

  it('takes interest from the movements and the estimated Thai tax from the tax model', () => {
    const y25 = m.years.find((y) => y.year === 2025)!;
    expect(y25.gain).toBe(2912);
    expect(y25.fees).toBe(70);
    expect(y25.interest).toBe(70);
    expect(y25.thaiTax).toBe(500);
    // net = realized (fees inside) + gross dividends + interest − withholding − Thai tax
    expect(y25.net).toBeCloseTo(2912 + 200 + 70 - 30 - 500);
    expect(m.taxKnown).toBe(true);
  });

  const ranged = (from: string | undefined, to: string, today?: string) =>
    buildIncome({
      trades,
      amount: thb,
      currency: 'THB',
      sells,
      dividends,
      movements: [interest],
      tax: digest,
      fallbackFx: 35,
      ...(from ? { from } : {}),
      to,
      ...(today ? { today } : {}),
    }).years.find((y) => y.year === 2025)!;

  it('shows Thai tax and interest only for calendar years fully inside the period', () => {
    const cut = ranged('2025-02-01', '2025-12-31');
    expect(cut.thaiTax).toBeNull();
    expect(cut.interest).toBe(0);
    expect(cut.net).toBeCloseTo(2912 + 200 - 30);
    const early = ranged(undefined, '2025-07-31');
    expect(early.thaiTax).toBeNull();
    expect(early.interest).toBe(0);
  });

  it('counts the current year as full when the period runs to today', () => {
    const now = ranged(undefined, '2025-07-31', '2025-07-31');
    expect(now.thaiTax).toBe(500);
    expect(now.interest).toBe(70);
  });

  it('a year with only Thai tax is listed only when fully inside the period', () => {
    const only = (from: string) =>
      buildIncome({
        trades: [],
        amount: thb,
        currency: 'THB',
        sells: [],
        dividends: { months: [], gross: [], wht: [] },
        movements: [],
        tax: digest,
        fallbackFx: 35,
        from,
        to: '2025-12-31',
      }).years.map((y) => y.year);
    expect(only('2025-01-01')).toEqual([2025]);
    expect(only('2025-06-01')).toEqual([]);
  });

  it('puts a trading loss on the negative side', () => {
    const r = buildIncome({
      trades: [],
      amount: thb,
      currency: 'THB',
      sells: [{ ...sells[0]!, gain: -400 }],
      dividends: { months: [], gross: [], wht: [] },
      movements: [],
      tax: null,
      fallbackFx: null,
    });
    expect(r.years).toEqual([
      { year: 2025, gain: 0, loss: -400, dividends: 0, interest: 0, fees: 0, wht: 0, thaiTax: null, net: -400 },
    ]);
    expect(r.taxKnown).toBe(false);
  });

  it('converts the Thai tax to USD at that year’s remittance rate', () => {
    const r = buildIncome({
      trades: [],
      amount: (t) => Number(t.total.ccy),
      currency: 'USD',
      sells: [],
      dividends: { months: [], gross: [], wht: [] },
      movements: [],
      tax: digest,
      fallbackFx: 35,
    });
    expect(r.years[0]!.thaiTax).toBeCloseTo(500 / 34);
  });
});

describe('cost drag', () => {
  const bot = new Map([['2024-03-01', 35.5]]);

  it('FX spread: THB paid over USD × BOT rate on a buy, BOT value over THB received on a sale', () => {
    // buy 1000 USD for 36000 at BOT 35.5 → 500 THB over the reference; the sale has no BOT rate (not counted)
    expect(fxSpreadOf(trades, bot, 'THB')).toEqual(new Map([[2024, 500]]));
    const sale = tx({ date: '2024-03-01', type: 'SEL', units: '1', gross: ['100.00', '3500.00'] });
    expect(fxSpreadOf([sale], bot, 'THB').get(2024)).toBeCloseTo(50);
    expect(fxSpreadOf([sale], bot, 'USD').get(2024)).toBeCloseTo(50 / 35.5);
  });

  it('stacks fees, FX spread, withholding and Thai tax per year and divides by the average capital', () => {
    const income = buildIncome({
      trades,
      amount: thb,
      currency: 'THB',
      sells,
      dividends,
      movements: [],
      tax: digest,
      fallbackFx: 35,
    });
    const c = buildCostDrag({
      income,
      spread: fxSpreadOf(trades, bot, 'THB'),
      capital: { years: [2024, 2025], capital: [36000, 0] },
    });
    expect(c.years).toEqual([2024, 2025]);
    expect(c.fees).toEqual([36, 70]);
    expect(c.fxSpread).toEqual([500, 0]);
    expect(c.wht).toEqual([15, 30]);
    expect(c.thaiTax).toEqual([0, 500]);
    expect(c.total).toEqual([551, 600]);
    expect(c.pct[0]).toBeCloseTo(551 / 36000);
    expect(c.pct[1]).toBeNull();
  });
});
