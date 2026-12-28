import { describe, expect, it } from 'vitest';
import type { RawPage } from '@/domain/types';
import { parseDocument } from '@/parsers';
import { buildTransaction, rederive, type RowInput } from '@/parsers/dime/rows';
import { selWhtRew, single, thBuy } from '../fixtures/cases';
import { pagesOf } from './helpers';

/** Damaged or odd documents: the parser must say what is wrong (never invent values) and keep what it could read. */

const mapStr = (pages: RawPage[], from: string | RegExp, to: string): RawPage[] =>
  pages.map((p) => ({ ...p, items: p.items.map((i) => (i.str.match(from) ? { ...i, str: to } : i)) }));
const dropStr = (pages: RawPage[], what: RegExp): RawPage[] =>
  pages.map((p) => ({ ...p, items: p.items.filter((i) => !what.test(i.str)) }));

const parsed = (pages: RawPage[]) => {
  const out = parseDocument(pages);
  if (out.kind !== 'parsed') throw new Error(`expected parsed, got ${out.kind}`);
  return out.result;
};
const rules = (pages: RawPage[]) => parsed(pages).issues.map((i) => `${i.rule}:${i.level}`);

describe('damaged offshore confirmation note', () => {
  it('the clean fixture has no issues (baseline for the cases below)', async () => {
    expect(rules(await pagesOf(single))).toEqual([]);
  });

  it('no pages, and pages with no recognisable text, are unknown rather than parsed', () => {
    expect(parseDocument([])).toMatchObject({ kind: 'unknown', pageCount: 0 });
    const noise: RawPage[] = [
      { page: 1, items: [{ str: 'lorem ipsum 1,234.56', x: 10, y: 10, w: 80, h: 6 }] },
      { page: 2, items: [] },
    ];
    expect(parseDocument(noise)).toMatchObject({ kind: 'unknown', pageCount: 2 });
  });

  it('a missing summary ("Total Buy" gone) is a P2 error, not a guess from the rows', async () => {
    const r = parsed(dropStr(await pagesOf(single), /^Total Buy$/));
    expect(r.issues.map((i) => `${i.rule}:${i.level}`)).toContain('P2:ERROR');
    expect(r.summary?.totalBuyTHB).toBeUndefined();
    expect(r.rows).toHaveLength(1); // the rows themselves are still read
  });

  it('a header without the invoice number reports P1 and keeps the other fields', async () => {
    const r = parsed(mapStr(await pagesOf(single), single.taxInvoiceNo, 'DIMEOS2025'));
    expect(r.header.taxInvoiceNo).toBeUndefined();
    expect(r.header.effectiveDate).toBe('2025-05-30');
    expect(r.issues).toContainEqual(
      expect.objectContaining({ rule: 'P1', level: 'ERROR', message: 'header field not found: taxInvoiceNo' }),
    );
  });

  it('an impossible issue date (31/02) is not read as a date', async () => {
    const r = parsed(mapStr(await pagesOf(single), /^02\/06\/2025$/, '31/02/2025'));
    expect(r.header.issueDate).toBeUndefined();
    expect(r.issues.map((i) => i.rule)).toContain('P1');
  });

  it('an invoice number whose date differs from the issue date is flagged H1', async () => {
    const wrong = single.taxInvoiceNo.replace('20250602', '20250603');
    const r = parsed(mapStr(await pagesOf(single), single.taxInvoiceNo, wrong));
    expect(r.issues.map((i) => `${i.rule}:${i.level}`)).toContain('H1:WARN');
  });

  it('an unknown transaction type is kept as ADJ with a P3 error naming it', async () => {
    const r = parsed(mapStr(await pagesOf(selWhtRew), /^REW$/, 'XYZ'));
    expect(r.rows.map((x) => x.type)).toEqual(['ADJ', 'BUY', 'SEL']);
    expect(r.issues).toContainEqual(
      expect.objectContaining({ rule: 'P3', level: 'ERROR', message: 'unknown transaction type "XYZ" stored as ADJ' }),
    );
  });

  it('a printed amount that is not a number never becomes a row value', async () => {
    const pages = await pagesOf(single);
    const gross = single.rows[0]!.gross[0];
    const r = parsed(mapStr(pages, new RegExp(`^${gross.replace('.', '\\.')}$`), 'N/A'));
    expect(r.rows[0]!.gross).toEqual({ ccy: '1642.99', thb: null }); // only the THB line was readable
    expect(r.issues.map((i) => `${i.rule}:${i.level}`)).toEqual(
      expect.arrayContaining(['P5:WARN', 'V1:WARN', 'V2:ERROR']),
    );
  });
});

describe('damaged Thai confirmation note', () => {
  it('without its Total VAT label the summary lacks it and a P2 error names the field', async () => {
    const r = parsed(dropStr(await pagesOf(thBuy), /^Total VAT$/i));
    expect(r.summary?.totalVatTHB).toBeUndefined();
    expect(r.summary?.netCustomerPaidTHB).toBe('991.67'); // the rest is still read
    expect(r.issues).toContainEqual(
      expect.objectContaining({ rule: 'P2', level: 'ERROR', message: 'summary field missing: totalVatTHB' }),
    );
  });
});

describe('buildTransaction and rederive', () => {
  const row = (over: Partial<RowInput> = {}): RowInput => ({
    taxInvoiceNo: 'DIMEOS20250602000101',
    lineIdx: 3,
    orderId: '512345',
    market: 'OFFSHORE',
    tradeDate: '2025-05-30',
    settlementDate: '2025-06-02',
    typeRaw: 'BUY',
    symbol: 'AAPL',
    units: '0.2500000',
    unitPrice: '200.10',
    currency: 'USD',
    gross: { ccy: '50.03', thb: '1642.99' },
    feeInclVat: { ccy: '0.08', thb: '2.63' },
    withholdingTax: { ccy: '0.00', thb: '0.00' },
    total: { ccy: '50.11', thb: '1645.62' },
    rowWarnings: [],
    source: { page: 1, y: 100 },
    ...over,
  });

  it('derives the effective price from gross / units, the implied FX from THB / USD, and the keys', () => {
    const { tx, issues } = buildTransaction(row());
    expect(issues).toEqual([]);
    expect(tx.effectivePrice).toBe('200.12'); // 50.03 / 0.25, not the printed 200.10
    expect(tx.impliedFx).toBe('32.840096');
    expect(tx.dedupeKey).toBe('DIMEOS20250602000101|512345');
    expect(tx.tradeKey).toBe('512345|2025-06-02|BUY|AAPL|0.2500000|50.03');
    expect(tx.instrument).toBe('STOCK');
  });

  it('keeps one row of two lines with the same order id apart by line index', () => {
    expect(buildTransaction(row({ lineIdx: 3 })).tx.id).not.toBe(buildTransaction(row({ lineIdx: 4 })).tx.id);
    expect(buildTransaction(row()).tx.id).toBe(buildTransaction(row()).tx.id);
  });

  it('zero units give a zero price instead of dividing by zero; zero gross has no implied FX', () => {
    expect(buildTransaction(row({ units: '0.0000000' })).tx.effectivePrice).toBe('0');
    const free = buildTransaction(row({ gross: { ccy: '0.00', thb: '0.00' } })).tx;
    expect(free.impliedFx).toBeUndefined();
  });

  it('a Thai-market row has no implied FX; a null THB amount has none either', () => {
    expect(buildTransaction(row({ market: 'TH' })).tx.impliedFx).toBeUndefined();
    expect(buildTransaction(row({ gross: { ccy: '50.03', thb: null } })).tx.impliedFx).toBeUndefined();
  });

  it('upper-cases a lower-case type and rejects an unknown one as ADJ', () => {
    expect(buildTransaction(row({ typeRaw: ' sel ' })).tx.type).toBe('SEL');
    const { tx, issues } = buildTransaction(row({ typeRaw: 'DIV' }));
    expect(tx.type).toBe('ADJ');
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ rule: 'P3', level: 'ERROR', rowIdx: 3 });
  });

  it('rederive follows an edited gross and drops a stale implied FX', () => {
    const { tx } = buildTransaction(row());
    const edited = rederive({ ...tx, gross: { ccy: '100.00', thb: '3300.00' }, units: '0.5000000' });
    expect(edited.effectivePrice).toBe('200');
    expect(edited.impliedFx).toBe('33');
    expect(edited.tradeKey).toBe('512345|2025-06-02|BUY|AAPL|0.5000000|100.00');
    const noThb = rederive({ ...tx, gross: { ccy: '100.00', thb: null } });
    expect(noThb).not.toHaveProperty('impliedFx');
  });
});
