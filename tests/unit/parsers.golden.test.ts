import { describe, expect, it } from 'vitest';
import { CASES, fortyRows, options, selWhtRew, single, thBuy, thSell, threeRows } from '../fixtures/cases';
import type { OsNoteSpec, ThNoteSpec } from '../fixtures/dimeFixture';
import { iso, parseSpec, plain } from './helpers';

function expectOsRows(spec: OsNoteSpec, rows: Awaited<ReturnType<typeof parseSpec>>['rows']): void {
  expect(rows).toHaveLength(spec.rows.length);
  spec.rows.forEach((r, i) => {
    const tx = rows[i]!;
    expect(tx.orderId).toBe(r.orderId);
    expect(tx.type).toBe(r.type);
    expect(tx.symbol).toBe(r.symbol);
    expect(tx.exchangeMic).toBe(r.mic);
    expect(tx.settlementDate).toBe(iso(r.settle));
    expect(tx.tradeDate).toBe(iso(spec.effective));
    expect(tx.units).toBe(plain(r.units));
    expect(tx.gross).toEqual({ ccy: plain(r.gross[0]), thb: plain(r.gross[1]) });
    expect(tx.feeInclVat).toEqual({ ccy: plain(r.fee[0]), thb: plain(r.fee[1]) });
    expect(tx.withholdingTax).toEqual({ ccy: plain(r.wht[0]), thb: plain(r.wht[1]) });
    expect(tx.total).toEqual({ ccy: plain(r.total[0]), thb: plain(r.total[1]) });
    expect(tx.dedupeKey).toBe(`${spec.taxInvoiceNo}|${r.orderId}`);
    expect(tx.market).toBe('OFFSHORE');
  });
}

function expectClean(issues: { rule: string; level: string; message: string }[]): void {
  expect(issues.map((i) => `${i.rule} ${i.level} ${i.message}`)).toEqual([]);
}

describe('offshore confirmation note (dime.offshore.cn@1)', () => {
  it('reads the header by English label anchors, values sitting above the labels', async () => {
    const r = await parseSpec(single);
    expect(r.header).toEqual({
      taxInvoiceNo: 'DIMEOS20250602000101',
      documentNo: single.documentNo,
      effectiveDate: '2025-05-30',
      issueDate: '2025-06-02',
      accountType: 'Limited Margin Account',
      accountNoMasked: '****0123',
    });
    expect(r.parserId).toBe('dime.offshore.cn@1');
  });

  it('parses one row and the summary with Discount (documents from 27 Jan 2025)', async () => {
    const r = await parseSpec(single);
    expectOsRows(single, r.rows);
    expect(r.summary).toMatchObject({
      discountTHB: '-0.50',
      totalFeeAfterDiscountExVatTHB: plain(single.summary.feeAfter!),
    });
    expect(r.fxNote).toEqual({ rate: '32.8400', asOf: '2025-05-29', source: 'BOT_AVG_BUY_TT' });
    expectClean(r.issues);
  });

  it('parses the TSM/GOOGL/SBLK example; Discount lines are optional; leading zeros kept', async () => {
    const r = await parseSpec(threeRows);
    expectOsRows(threeRows, r.rows);
    expect(r.rows[0]!.orderId).toBe('043911');
    expect(r.summary?.discountTHB).toBeUndefined();
    // total THB 1,985.20 vs gross+fee 1,985.19: inside V2's ±0.01
    expectClean(r.issues);
  });

  it('follows the table across three pages, with BRK.B, a 7-digit amount and a rounded penny-stock price', async () => {
    const r = await parseSpec(fortyRows);
    expect(r.pageCount).toBe(4);
    expect(r.rowsPerPage).toEqual({ 1: 16, 2: 24 });
    expectOsRows(fortyRows, r.rows);
    expect(r.rows[20]!.gross.thb).toBe(plain(fortyRows.rows[20]!.gross[1]));
    expect(r.rows[20]!.gross.thb!.length).toBeGreaterThan(9); // ≥ 1,000,000.00 printed with commas
    const aim = r.rows.find((x) => x.symbol === 'AIM')!;
    expect(aim.unitPrice).toBe('0.14');
    expect(aim.effectivePrice).toBe('0.1445'); // metrics must use gross/units, not the printed price
    expectClean(r.issues);
  });

  it('handles REW (not in Total Buy) and SEL with withholding tax', async () => {
    const r = await parseSpec(selWhtRew);
    expectOsRows(selWhtRew, r.rows);
    expect(r.rows.map((x) => x.type)).toEqual(['REW', 'BUY', 'SEL']);
    expect(r.rows[2]!.withholdingTax.ccy).toBe('0.50');
    expectClean(r.issues);
  });

  it('reads option contracts from the OCC symbol on the Order ID line', async () => {
    const r = await parseSpec(options);
    const [buy, sel, amd] = r.rows;
    expect(buy).toMatchObject({
      instrument: 'OPTION',
      symbol: 'NVDA250822C00180000',
      option: {
        underlying: 'NVDA',
        expiry: '2025-08-22',
        right: 'C',
        strike: '180.000',
        occSymbol: 'NVDA250822C00180000',
      },
      units: '1.0000000',
      effectivePrice: '7',
    });
    expect(buy!.exchangeMic).toBeUndefined();
    expect(sel).toMatchObject({ type: 'SEL', instrument: 'OPTION' });
    expect(amd).toMatchObject({ instrument: 'STOCK', symbol: 'AMD', exchangeMic: 'XNAS' });
    expectClean(r.issues);
  });
});

describe('Thai confirmation note (dime.th.cn@1)', () => {
  const check = async (spec: ThNoteSpec) => {
    const r = await parseSpec(spec);
    expect(r.docType).toBe('TH_CONFIRMATION_NOTE');
    expect(r.parserId).toBe('dime.th.cn@1');
    expect(r.header.taxInvoiceNo).toBe(spec.taxInvoiceNo);
    expect(r.header.documentNo).toBe(spec.documentNo);
    expect(r.header.accountType).toBe('Cash Balance');
    const row = spec.rows[0]!;
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({
      market: 'TH',
      currency: 'THB',
      orderId: row.orderNo,
      type: row.type,
      symbol: row.symbol,
      units: plain(row.units),
      gross: { ccy: plain(row.gross), thb: plain(row.gross) },
      feeBreakdownTH: { feeExVat: row.fee, vat: row.vat },
      withholdingTax: { ccy: '0.00', thb: '0.00' },
      total: { ccy: plain(row.total), thb: plain(row.total) },
    });
    expect(r.rows[0]!.impliedFx).toBeUndefined();
    expectClean(r.issues);
    return r;
  };
  it('parses a buy (Net Customer Paid)', async () => {
    const r = await check(thBuy);
    expect(r.rows[0]!.feeInclVat).toEqual({ ccy: '1.67', thb: '1.67' });
    expect(r.summary?.netCustomerPaidTHB).toBe('991.67');
  });
  it('parses a sell (Net Customer Received)', async () => {
    const r = await check(thSell);
    expect(r.summary?.netCustomerReceivedTHB).toBe('1966.68');
  });
});

describe('golden output', () => {
  for (const [name, spec] of Object.entries(CASES)) {
    it(`${name} matches its golden file`, async () => {
      // The parse trace has its own test (parseTrace.test.ts); the golden files hold what was read.
      const { trace: _trace, ...r } = await parseSpec(spec);
      await expect(JSON.stringify(r, null, 1)).toMatchFileSnapshot(`../fixtures/golden/${name}.json`);
    });
  }
});
