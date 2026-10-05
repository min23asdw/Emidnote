import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type EmidDB } from '@/db/dexie';
import { parseCsv, detectDelimiter } from '@/import/csv/parse';
import { detectDayOrder, readAmount, readBool, readDate } from '@/import/csv/values';
import { readCashCsv, templateCsv, MOVEMENT_COLUMNS, type CsvRows } from '@/import/csv/cashCsv';
import type { CashMovement, Dividend } from '@/domain/tax/types';
import { commitCsv, previewCsv, undoCsv } from '@/features/tax/csvRecords';
import { readTaxRecords, readTaxSettings, saveMovement, saveTaxSettings } from '@/features/tax/taxStore';

describe('parseCsv', () => {
  it('reads RFC 4180: BOM, quotes, escaped quotes, line breaks in cells, CRLF, blank lines', () => {
    const rows = parseCsv('\uFEFFa,b,c\r\n"1,000","say ""hi""","two\r\nlines"\r\n\r\nx,,z\n');
    expect(rows).toEqual([
      { line: 1, cells: ['a', 'b', 'c'] },
      { line: 2, cells: ['1,000', 'say "hi"', 'two\r\nlines'] },
      { line: 5, cells: ['x', '', 'z'] },
    ]);
  });

  it('detects ; and tab delimiters (Excel in comma-decimal locales)', () => {
    expect(detectDelimiter('date;kind;amount_usd\n')).toBe(';');
    expect(detectDelimiter('date\tkind\n')).toBe('\t');
    expect(detectDelimiter('"a;b",c\n')).toBe(',');
    expect(detectDelimiter('# note, with, commas\ndate;kind\n')).toBe(';');
    expect(parseCsv('a;b\n1;2')).toEqual([
      { line: 1, cells: ['a', 'b'] },
      { line: 2, cells: ['1', '2'] },
    ]);
  });

  it('handles a lone CR line ending and a last line without newline', () => {
    expect(parseCsv('a\rb').map((r) => r.cells)).toEqual([['a'], ['b']]);
  });
});

describe('cell readers', () => {
  it('dates: ISO, Thai-locale day-first, Buddhist years, Excel time tails, impossible days', () => {
    expect(readDate('2025-01-15', null)).toEqual({ ok: true, value: '2025-01-15' });
    expect(readDate('2025/1/5', null)).toEqual({ ok: true, value: '2025-01-05' });
    expect(readDate('15/1/2568', 'DMY')).toEqual({ ok: true, value: '2025-01-15' });
    expect(readDate('1/15/2025 0:00', 'MDY')).toEqual({ ok: true, value: '2025-01-15' });
    expect(readDate('30/02/2025', 'DMY')).toEqual({ ok: false, error: 'date' });
    expect(readDate('15-Jan-25', 'DMY')).toEqual({ ok: false, error: 'date' });
    expect(readDate('5/1/2025', null)).toEqual({ ok: false, error: 'dateAmbiguous' });
  });

  it('day order is decided per file', () => {
    expect(detectDayOrder(['15/1/2025', '3/2/2025'])).toEqual({ order: 'DMY', assumed: false });
    expect(detectDayOrder(['1/15/2025', '3/2/2025'])).toEqual({ order: 'MDY', assumed: false });
    expect(detectDayOrder(['3/2/2025'])).toEqual({ order: 'DMY', assumed: true });
    expect(detectDayOrder(['2025-02-03'])).toEqual({ order: 'DMY', assumed: false });
    expect(detectDayOrder(['15/1/2025', '1/15/2025'])).toBeNull();
  });

  it('amounts: separators and currency signs go, signs and decimal commas are refused', () => {
    expect(readAmount('1,234.50')).toEqual({ ok: true, value: '1234.50' });
    expect(readAmount(' ฿ 34,500 ')).toEqual({ ok: true, value: '34500' });
    expect(readAmount('$100.25')).toEqual({ ok: true, value: '100.25' });
    expect(readAmount('100 USD')).toEqual({ ok: true, value: '100' });
    expect(readAmount('+5')).toEqual({ ok: true, value: '5' });
    expect(readAmount('')).toEqual({ ok: true, value: null });
    expect(readAmount('-')).toEqual({ ok: true, value: null });
    expect(readAmount('-5')).toEqual({ ok: false, error: 'negative' });
    expect(readAmount('(5.00)')).toEqual({ ok: false, error: 'negative' });
    expect(readAmount('1,5')).toEqual({ ok: false, error: 'number' });
    expect(readAmount('0,500')).toEqual({ ok: false, error: 'number' });
    expect(readAmount('12a')).toEqual({ ok: false, error: 'number' });
  });

  it('yes/no in both languages', () => {
    expect(readBool('ใช่')).toEqual({ ok: true, value: true });
    expect(readBool('FALSE')).toEqual({ ok: true, value: false });
    expect(readBool('')).toEqual({ ok: true, value: null });
    expect(readBool('maybe')).toEqual({ ok: false, error: 'bool' });
  });
});

const MOVES = [
  'date,kind,amount_usd,amount_thb,fx,to_thailand,ref,note',
  '# a comment row',
  '15/01/2025,THB_TO_USD,"1,000.00","34,500",34.5,,FCD-1,first',
  '20/03/2025,usd to thb,500,17000,34.00,no,,',
  '20/03/2025,แลกกลับ,250,8500,34,,,',
  '01/04/2025,DEPOSIT_THB,99,5000,33,,,',
  '02/04/2025,NOPE,1,,,,,',
  '31/04/2025,INTEREST,-1,,,,,',
].join('\r\n');

describe('readCashCsv', () => {
  it('maps the movement template to CashMovement records with stable ids', () => {
    const r = readCashCsv(MOVES, { USD_TO_THB: ['แลกกลับ'] });
    expect(r.ok && r.kind).toBe('movements');
    if (!r.ok) return;
    const [a, b, c, d, e, f] = r.rows as { line: number; record?: CashMovement; errors: unknown[] }[];
    expect(a!.line).toBe(3);
    expect(a!.record).toMatchObject({
      date: '2025-01-15',
      kind: 'THB_TO_USD',
      amountUSD: '1000.00',
      amountTHB: '34500',
      fx: '34.5',
      isRemittanceToThailand: false,
      source: 'CSV_IMPORT',
      evidenceRef: 'FCD-1',
      note: 'first',
    });
    expect(a!.record!.id).toMatch(/^csv_[0-9a-f]{14}_1$/);
    // "no" keeps it abroad; blank means it came home (conservative)
    expect(b!.record).toMatchObject({ kind: 'USD_TO_THB', isRemittanceToThailand: false });
    expect(c!.record).toMatchObject({ kind: 'USD_TO_THB', isRemittanceToThailand: true });
    // THB-only kinds drop USD and the rate
    expect(d!.record).not.toHaveProperty('amountUSD');
    expect(d!.record).not.toHaveProperty('fx');
    expect(e!.errors).toEqual([{ column: 'kind', code: 'kind' }]);
    expect(f!.errors).toEqual([
      { column: 'date', code: 'date' },
      { column: 'amount_usd', code: 'negative' },
    ]);
    // same file again → same ids
    const again = readCashCsv(MOVES, { USD_TO_THB: ['แลกกลับ'] });
    expect(again.ok && again.rows.map((x) => x.record?.id)).toEqual(r.rows.map((x) => x.record?.id));
  });

  it('two equal rows stay two records', () => {
    const r = readCashCsv('date,kind,amount_usd\n2025-01-02,DEPOSIT_USD,10\n2025-01-02,DEPOSIT_USD,10\n');
    const ids = r.ok ? r.rows.map((x) => x.record!.id) : [];
    expect(ids).toHaveLength(2);
    expect(ids[0]!.replace(/_1$/, '')).toBe(ids[1]!.replace(/_2$/, ''));
  });

  it('reads the dividend template', () => {
    const r = readCashCsv('pay_date,symbol,gross_usd,wht_usd,fx,note\n2025-03-10,aapl,1.00,0.15,,\n2025-03-11,,x,,,\n');
    expect(r.ok && r.kind).toBe('dividends');
    if (!r.ok) return;
    expect(r.rows[0]!.record as Dividend).toMatchObject({ symbol: 'AAPL', grossUSD: '1.00', whtUSD: '0.15' });
    expect(r.rows[1]!.errors).toEqual([
      { column: 'symbol', code: 'required' },
      { column: 'gross_usd', code: 'number' },
    ]);
  });

  it('file problems: empty, unknown header, missing column, mixed day order', () => {
    expect(readCashCsv('\uFEFF# only comments\n')).toEqual({ ok: false, problem: 'empty' });
    expect(readCashCsv('a,b\n1,2')).toEqual({ ok: false, problem: 'unknownHeader' });
    expect(readCashCsv('kind,amount_usd\nINTEREST,1')).toEqual({
      ok: false,
      problem: 'unknownHeader',
      missing: ['date'],
    });
    expect(readCashCsv('date,kind\n15/1/2025,INTEREST\n1/15/2025,INTEREST')).toEqual({
      ok: false,
      problem: 'mixedDayOrder',
    });
  });

  it('headers match loosely and the template reads back as zero rows', () => {
    const r = readCashCsv('Date, KIND ,Amount USD\n2025-01-02,interest,1\n');
    expect(r.ok && r.rows[0]!.record).toMatchObject({ kind: 'INTEREST', amountUSD: '1' });
    const tpl = templateCsv('movements', ['help, with comma'], [['2025-01-15', 'THB_TO_USD', '1000']]);
    expect(tpl.startsWith('\uFEFF' + MOVEMENT_COLUMNS.join(','))).toBe(true);
    const back = readCashCsv(tpl);
    expect(back.ok && back.rows).toEqual([]);
    // removing the # of the example makes it a row
    const used = readCashCsv(tpl.replace('#2025', '2025'));
    expect(used.ok && used.rows[0]!.record).toMatchObject({ kind: 'THB_TO_USD', amountUSD: '1000' });
  });
});

function rowsOf(text: string): CsvRows {
  const r = readCashCsv(text);
  if (!r.ok) throw new Error(r.problem);
  return r;
}

let db: EmidDB;
let n = 0;
beforeEach(async () => {
  db = openDb(`cash-csv-${++n}`);
  await db.open();
});
afterEach(async () => {
  await db.delete();
});

describe('CSV import into the store (spec §13 M9: the template lands in CashMovement)', () => {
  const csv = [
    'date,kind,amount_usd,amount_thb,fx,to_thailand,ref,note',
    '2025-01-15,THB_TO_USD,1000,34500,34.5,,,',
    '2025-03-20,USD_TO_THB,500,,,,,', // a remittance with neither rate nor THB: rejected like the form does
    '2025-04-01,USD_TO_THB,200,6800,34,,,',
    '2025-05-01,INTEREST,1.25,,,,,',
  ].join('\n');

  it('previews, writes new rows, recognises them on re-import, and undoes the batch', async () => {
    const preview = await previewCsv(db, rowsOf(csv));
    expect(preview.rows.map((r) => r.status)).toEqual(['new', 'error', 'new', 'new']);
    expect(preview.rows[1]!.errors).toEqual([{ column: 'fx', code: 'check' }]);

    expect(await commitCsv(db, preview, false, 'b1')).toBe(3);
    const { movements } = await readTaxRecords(db);
    expect(movements.map((m) => [m.date, m.kind, m.amountUSD, m.isRemittanceToThailand, m.source, m.batchId])).toEqual([
      ['2025-01-15', 'THB_TO_USD', '1000', false, 'CSV_IMPORT', 'b1'],
      ['2025-04-01', 'USD_TO_THB', '200', true, 'CSV_IMPORT', 'b1'],
      ['2025-05-01', 'INTEREST', '1.25', false, 'CSV_IMPORT', 'b1'],
    ]);

    const again = await previewCsv(db, rowsOf(csv));
    expect(again.rows.map((r) => r.status)).toEqual(['exists', 'error', 'exists', 'exists']);

    // a MANUAL split on an imported movement goes with the undo
    const remit = movements.find((m) => m.kind === 'USD_TO_THB')!;
    await saveTaxSettings(db, { manual: { [remit.id]: { PRINCIPAL: '200' }, keep: { GAIN: '1' } } });
    expect(await undoCsv(db, 'b1')).toBe(3);
    expect((await readTaxRecords(db)).movements).toEqual([]);
    expect((await readTaxSettings(db)).manual).toEqual({ keep: { GAIN: '1' } });
  });

  it('a row like one entered by hand is held back unless asked for', async () => {
    await saveMovement(db, {
      id: 'hand',
      date: '2025-01-15',
      kind: 'THB_TO_USD',
      amountUSD: '1000.00',
      amountTHB: '34500',
      isRemittanceToThailand: false,
      source: 'MANUAL',
    });
    const preview = await previewCsv(db, rowsOf(csv));
    expect(preview.rows[0]!.status).toBe('similar');
    expect(await commitCsv(db, preview, false, 'b2')).toBe(2);
    expect(await db.cash.count()).toBe(3);
    expect(await commitCsv(db, preview, true, 'b3')).toBe(3);
    expect(await db.cash.count()).toBe(4);
  });

  it('dividends: imported with net and rate computed, checked like the form', async () => {
    const read = rowsOf('pay_date,symbol,gross_usd,wht_usd\n2025-03-10,AAPL,2.00,0.30\n2025-03-11,MSFT,1,2\n');
    const preview = await previewCsv(db, read);
    expect(preview.rows.map((r) => r.status)).toEqual(['new', 'error']);
    expect(preview.rows[1]!.errors).toEqual([{ column: 'wht_usd', code: 'check' }]);
    expect(await commitCsv(db, preview, false, 'd1')).toBe(1);
    const { dividends } = await readTaxRecords(db);
    expect(dividends[0]).toMatchObject({
      symbol: 'AAPL',
      netUSD: '1.7',
      whtRate: '0.15',
      source: 'CSV_IMPORT',
      batchId: 'd1',
    });
    expect((await previewCsv(db, read)).rows[0]!.status).toBe('exists');
    expect(await undoCsv(db, 'd1')).toBe(1);
    expect(await db.dividends.count()).toBe(0);
  });

  it('a malformed stored row does not break the preview', async () => {
    await db.cash.put({ id: 'bad', date: '2025-01-15', kind: 'THB_TO_USD', amountUSD: 'x' } as never);
    const preview = await previewCsv(db, rowsOf(csv));
    expect(preview.rows[0]!.status).toBe('new');
  });
});
