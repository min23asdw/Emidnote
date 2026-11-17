import { describe, expect, it } from 'vitest';
import Decimal from 'decimal.js';
import { estimatePrincipal } from '@/domain/tax/principalEstimate';
import { invoiceOf, salesReport } from '@/domain/tax/salesReport';
import { runLedger } from '@/domain/lots';
import { buildTaxModel } from '@/domain/tax/model';
import { DEFAULT_TAX_SETTINGS, type CashMovement, type Dividend } from '@/domain/tax/types';
import { tx } from './domain.helpers';

const eq = (a: string | null | undefined, b: string) => expect(new Decimal(a ?? 'NaN').eq(b), `${a} = ${b}`).toBe(true);

// Buy 1,000 USD at 35, sell for 1,200 at 34 (gain 200), reinvest 1,500 at 33: only 300 of it is new money.
const trades = [
  tx({ id: 'b1', date: '2025-01-10', type: 'BUY', symbol: 'AAA', units: '10', gross: ['1000', '35000'] }),
  tx({ id: 's1', date: '2025-03-10', type: 'SEL', symbol: 'AAA', units: '10', gross: ['1200', '40800'] }),
  tx({ id: 'b2', date: '2025-04-10', type: 'BUY', symbol: 'BBB', units: '5', gross: ['1500', '49500'] }),
];

describe('principal estimated from purchases', () => {
  it('counts only the new money; reinvested proceeds are not principal twice', () => {
    const p = estimatePrincipal(trades, [], []);
    expect(p.deposits.map((d) => [d.date, d.amountUSD, d.amountTHB])).toEqual([
      ['2025-01-10', '1000', '35000'],
      ['2025-04-10', '300', '9900'],
    ]);
    eq(p.totalUSD, '1300');
    eq(p.totalTHB, '44900');
    expect(p.byYear).toEqual([{ year: 2025, usd: '1300', thb: '44900' }]);
    expect(p.deposits.every((d) => d.source === 'ESTIMATE' && d.kind === 'DEPOSIT_USD')).toBe(true);
  });

  it('dividends fund purchases too, and money taken home is gone', () => {
    const div: Dividend = {
      id: 'd',
      symbol: 'K',
      payDate: '2025-03-20',
      grossUSD: '100',
      whtUSD: '15',
      whtRate: '0.15',
      netUSD: '85',
    };
    eq(estimatePrincipal(trades, [div], []).totalUSD, '1215'); // 1,000 + (1,500 − 1,200 − 85)
    const home: CashMovement = {
      id: 'h',
      date: '2025-03-15',
      kind: 'USD_TO_THB',
      amountUSD: '1200',
      fx: '34',
      isRemittanceToThailand: true,
      source: 'MANUAL',
    };
    eq(estimatePrincipal(trades, [], [home]).totalUSD, '2500'); // proceeds went home, so b2 was all new money
  });

  it('same day: a switch (sell then buy) is not new money; Thai rows and excluded rows are ignored', () => {
    const p = estimatePrincipal(
      [
        tx({ date: '2025-01-10', type: 'BUY', units: '1', gross: ['100', '3500'] }),
        tx({ date: '2025-02-10', type: 'BUY', units: '1', gross: ['100', '3500'] }),
        tx({ date: '2025-02-10', type: 'SEL', units: '1', gross: ['100', '3500'] }),
        tx({ date: '2025-03-10', type: 'BUY', units: '1', gross: ['999', '999'], market: 'TH' }),
        tx({ date: '2025-03-11', type: 'BUY', units: '1', gross: ['999', '999'], excluded: true }),
      ],
      [],
      [],
    );
    eq(p.totalUSD, '100');
  });
});

describe('sales report (what was bought, what was sold, at what rates)', () => {
  const ledger = runLedger({ transactions: trades, method: 'FIFO' });

  it('one row per sale with cost, proceeds, both rates and the invoices', () => {
    const r = salesReport({ ledger, transactions: trades, newMoney: { byYear: [] } });
    expect(r.rows).toHaveLength(1);
    const s = r.rows[0]!;
    expect(s).toMatchObject({ sellDate: '2025-03-10', symbol: 'AAA', sellInvoice: 'INV' });
    eq(s.units, '10');
    eq(s.proceedsUSD, '1200');
    eq(s.proceedsTHB, '40800');
    eq(s.fxSell, '34');
    eq(s.costUSD, '1000');
    eq(s.costTHB, '35000');
    eq(s.fxBuy, '35');
    eq(s.gainUSD, '200');
    eq(s.gainTHB, '5800');
    eq(s.fxComponentTHB, '-1000'); // 1,000 × (34 − 35)
    expect(s.parts).toEqual([
      {
        buyDate: '2025-01-10',
        units: '10',
        costUSD: '1000',
        costTHB: '35000',
        fxBuy: '35',
        buyInvoice: 'INV',
        buyDoc: { id: 'doc' },
      },
    ]);
  });

  it("each purchase points at its PDF and the row's place on the page, so the card can open or download it", () => {
    const placed = trades.map((t) => (t.id === 'b1' ? { ...t, documentId: 'pdf-b1', source: { page: 2, y: 310 } } : t));
    const r = salesReport({ ledger, transactions: placed, newMoney: { byYear: [] } });
    expect(r.rows[0]!.parts[0]!.buyDoc).toEqual({ id: 'pdf-b1', page: 2, y: 310 });
  });

  it('yearly summary: new money, everything bought, cost of what was sold, proceeds and gain', () => {
    const r = salesReport({ ledger, transactions: trades, newMoney: estimatePrincipal(trades, [], []) });
    expect(r.years).toHaveLength(1);
    const y = r.years[0]!;
    eq(y.newMoneyUSD, '1300');
    eq(y.boughtUSD, '2500');
    eq(y.soldCostUSD, '1000');
    eq(y.proceedsUSD, '1200');
    eq(y.gainTHB, '5800');
    expect(y.sales).toBe(1);
  });

  it('a sale with no purchase uses the cost the user gave, valued at the sale rate', () => {
    const lone = [tx({ id: 'x', date: '2025-05-01', type: 'SEL', symbol: 'ZZZ', units: '2', gross: ['50', '1700'] })];
    const l = runLedger({ transactions: lone, method: 'FIFO' });
    const r0 = salesReport({ ledger: l, transactions: lone, newMoney: { byYear: [] } });
    expect(r0.rows[0]).toMatchObject({ symbol: 'ZZZ', unmatchedUnits: '2', parts: [] });
    eq(r0.rows[0]!.gainUSD, '50');
    const r1 = salesReport({ ledger: l, transactions: lone, newMoney: { byYear: [] }, unmatchedCostUSD: { x: '40' } });
    eq(r1.rows[0]!.gainUSD, '10');
    eq(r1.rows[0]!.costTHB, '1360'); // 40 × 34
  });

  it('a sale that is partly matched keeps one row', () => {
    const part = [
      tx({ id: 'p1', date: '2025-01-01', type: 'BUY', units: '1', gross: ['10', '350'] }),
      tx({ id: 'p2', date: '2025-02-01', type: 'SEL', units: '3', gross: ['30', '1020'] }),
    ];
    const r = salesReport({
      ledger: runLedger({ transactions: part, method: 'FIFO' }),
      transactions: part,
      newMoney: { byYear: [] },
    });
    expect(r.rows).toHaveLength(1);
    eq(r.rows[0]!.units, '3');
    expect(r.rows[0]!.unmatchedUnits).toBe('2');
  });

  it('a partly matched sale shows rates over the whole row, not just the matched part', () => {
    const part = [
      tx({ id: 'p1', date: '2025-01-01', type: 'BUY', units: '1', gross: ['10', '350'] }),
      tx({ id: 'p2', date: '2025-02-01', type: 'SEL', units: '3', gross: ['30', '1020'] }),
    ];
    const r = salesReport({
      ledger: runLedger({ transactions: part, method: 'FIFO' }),
      transactions: part,
      newMoney: { byYear: [] },
      unmatchedCostUSD: { p2: '20' },
    });
    const row = r.rows[0]!;
    // Matched cost 10 USD / 350 THB plus the user's 20 USD valued at the sale rate 34 (680 THB).
    eq(row.costUSD, '30');
    eq(row.costTHB, '1030');
    expect(new Decimal(row.fxBuy ?? 'NaN').toDecimalPlaces(10).toFixed()).toBe('34.3333333333');
    eq(row.fxSell, '34');
  });

  it('invoice number is the first part of the dedupe key', () => {
    expect(invoiceOf({ ...trades[0]!, dedupeKey: 'DIMEOS20250110000001|123' })).toBe('DIMEOS20250110000001');
    expect(invoiceOf(undefined)).toBeNull();
  });
});

describe('the tax model uses the estimate only without recorded transfers', () => {
  const base = {
    dividends: [],
    taxYears: [],
    settings: DEFAULT_TAX_SETTINGS,
    draftTwoYear: false,
    today: '2026-10-04',
  };

  it('estimate: bringing home 1,000 USD is all principal (no tax)', () => {
    const m = buildTaxModel({
      ...base,
      transactions: trades,
      movements: [
        {
          id: 'h',
          date: '2025-06-01',
          kind: 'USD_TO_THB',
          amountUSD: '1000',
          fx: '33',
          isRemittanceToThailand: true,
          source: 'MANUAL',
        },
      ],
    });
    expect(m.principal.source).toBe('ESTIMATE');
    eq(m.principal.totalUSD, '1300');
    eq(m.allocation.byYear[0]!.principalTHB, '33000');
    eq(m.allocation.byYear[0]!.gainTHB, '0');
    expect(m.sales.rows).toHaveLength(1);
  });

  it('recorded transfers replace the estimate', () => {
    const m = buildTaxModel({
      ...base,
      transactions: trades,
      movements: [
        {
          id: 'in',
          date: '2025-01-05',
          kind: 'THB_TO_USD',
          amountUSD: '500',
          amountTHB: '17500',
          isRemittanceToThailand: false,
          source: 'MANUAL',
        },
      ],
    });
    expect(m.principal).toMatchObject({ source: 'RECORDED', totalUSD: '500', totalTHB: '17500' });
  });

  it('reuses the ledger from the memo for the same transactions, per cost method (performance audit)', () => {
    const memo = new Map<string, unknown>();
    const input = { ...base, transactions: trades, movements: [] };
    const a = buildTaxModel(input, memo);
    const b = buildTaxModel(
      { ...input, taxYears: [{ year: 2025, otherIncome: [], deductions: [], residentDays: 200 }] },
      memo,
    );
    expect(b.ledger).toBe(a.ledger);
    const c = buildTaxModel({ ...input, settings: { ...DEFAULT_TAX_SETTINGS, costMethod: 'AVERAGE' } }, memo);
    expect(c.ledger).not.toBe(a.ledger);
    expect(c.ledger.method).toBe('AVERAGE');
  });
});
