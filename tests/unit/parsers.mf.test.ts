import { describe, expect, it } from 'vitest';
import { mfBuy, mfSell } from '../fixtures/cases';
import type { MfNoteSpec } from '../fixtures/dimeFixture';
import { runLedger } from '@/domain/lots';
import { buildDashboard } from '@/features/dashboard/model';
import { assetTypeOf } from '@/features/dashboard/assetType';
import { detectMf, parseMf } from '@/parsers/dime/mfConfirmation';
import { pagesOf, parseSpec, plain } from './helpers';

const check = async (spec: MfNoteSpec) => {
  const r = await parseSpec(spec);
  expect(r.docType).toBe('MF_CONFIRMATION_NOTE');
  expect(r.parserId).toBe('dime.mf.cn@2');
  expect(r.header).toMatchObject({
    taxInvoiceNo: spec.taxInvoiceNo,
    documentNo: spec.documentNo.replace(' ', ''),
    accountType: 'Mutual Fund',
  });
  expect(r.issues).toEqual([]);
  return r;
};

describe('mutual-fund confirmation note (dime.mf.cn@2)', () => {
  it('reads a subscription as a Thai-market FUND buy, fee on top of the gross', async () => {
    const r = await check(mfBuy);
    const row = mfBuy.rows[0]!;
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({
      market: 'TH',
      instrument: 'FUND',
      currency: 'THB',
      type: 'BUY',
      orderId: row.orderId,
      symbol: row.fund,
      units: row.units,
      unitPrice: row.nav,
      gross: { ccy: '1000.00', thb: '1000.00' },
      feeInclVat: { ccy: '2.67', thb: '2.67' },
      total: { ccy: '1002.67', thb: '1002.67' },
      withholdingTax: { ccy: '0.00', thb: '0.00' },
      settlementDate: '2026-01-05',
    });
    expect(r.summary).toMatchObject({ totalBuyTHB: '1000.00', totalSellTHB: '0.00', totalVatTHB: '0.17' });
  });

  it('reads a redemption as a sell with the fee taken off', async () => {
    const r = await check(mfSell);
    expect(r.rows[0]).toMatchObject({
      type: 'SEL',
      instrument: 'FUND',
      gross: { thb: plain('500.00') },
      total: { thb: '498.93' },
    });
  });

  it('treats a switch like a sell plus a buy and checks the order-type totals', async () => {
    const spec: MfNoteSpec = {
      ...mfBuy,
      taxInvoiceNo: 'DIMEMF20260301000003',
      effective: '01/03/2026',
      issue: '01/03/2026',
      rows: [
        { ...mfSell.rows[0]!, orderId: '2202603010000003', type: 'SWO', fund: 'TEST A-E' },
        { ...mfBuy.rows[0]!, orderId: '2202603010000004', type: 'SWI', fund: 'TEST B-E' },
      ],
      summary: { sub: '0.00', swi: '1,000.00', red: '0.00', swo: '500.00', feeEx: '3.50', vat: '0.24' },
    };
    const r = await check(spec);
    expect(r.rows.map((x) => [x.type, x.symbol])).toEqual([
      ['SEL', 'TEST A-E'],
      ['BUY', 'TEST B-E'],
    ]);
  });

  it('flags a summary that disagrees with the rows (V3)', async () => {
    const r = await parseSpec({ ...mfBuy, summary: { ...mfBuy.summary, sub: '900.00' } });
    expect(r.issues.map((i) => i.rule)).toContain('V3');
  });

  it('feeds the ledger and is shown as a fund, not a stock', async () => {
    const buy = (await parseSpec(mfBuy)).rows[0]!;
    const sell = (await parseSpec(mfSell)).rows[0]!;
    const txs = [buy, sell].map((t, i) => ({ ...t, id: `t${i}`, documentId: `d${i}` }));
    const ledger = runLedger({ transactions: txs, method: 'AVERAGE' });
    const [pos] = ledger.positions;
    expect(ledger.positions).toHaveLength(1);
    expect(pos).toMatchObject({ market: 'TH', instrument: 'FUND', units: '60' });
    expect(assetTypeOf(pos!, 'Unknown')).toBe('FUND');
  });

  it('shows on the Thai-market dashboard beside Thai stocks, with the fee in the cost', async () => {
    const buy = (await parseSpec(mfBuy)).rows[0]!;
    const txs = [{ ...buy, id: 't0', documentId: 'd0' }];
    const m = buildDashboard(txs, [], { symbols: [], market: 'TH', currency: 'THB' }, '2026-01-31');
    expect(m.empty).toBe(false);
    expect(m.allSymbols).toEqual([buy.symbol]);
    expect(m.kpis.invested).toBeCloseTo(1002.67, 2); // gross + fee
    expect(m.pnl.assetTypes.map((a) => a.name)).toEqual(['FUND']);
  });
});

describe('mutual-fund note detection and wrapped names', () => {
  it('does not take a fund statement (no "Confirmation Note") for a fund note', async () => {
    const pages = (await pagesOf(mfBuy)).map((p) => ({
      ...p,
      items: p.items.filter((i) => !/Confirmation Note/.test(i.str)),
    }));
    expect(detectMf(pages)).toBe(0);
    expect(detectMf(await pagesOf(mfBuy))).toBe(1);
  });

  it('keeps the tail of a fund name that wraps onto a second line', async () => {
    const pages = await pagesOf(mfBuy);
    const first = pages[0]!;
    const name = first.items.find((i) => i.str === mfBuy.rows[0]!.fund)!;
    const items = first.items.flatMap((i) =>
      i === name
        ? [
            { ...i, str: 'TEST GLOBAL' },
            { ...i, str: 'UH-E', y: i.y + 7 },
          ]
        : [i],
    );
    const r = parseMf([{ ...first, items }, ...pages.slice(1)]);
    expect(r.rows[0]!.symbol).toBe('TEST GLOBAL UH-E');
  });
});
