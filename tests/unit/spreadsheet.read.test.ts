import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { decodeCsv, detectDelimiter, parseCsv, readCsv } from '@/features/import/spreadsheet/readCsv';
import { defaultSheetIndex, loadSpreadsheet } from '@/features/import/spreadsheet/readFile';
import { readXlsx } from '@/features/import/spreadsheet/readXlsx';
import { sanitizeText } from '@/features/import/spreadsheet/sanitize';

const enc = (s: string) => new TextEncoder().encode(s);

describe('CSV parsing', () => {
  it('handles quotes, escaped quotes, embedded commas and newlines', () => {
    const rows = parseCsv('a,b,c\r\n"x, y","say ""hi""","l1\nl2"\r\n', ',');
    expect(rows).toEqual([
      ['a', 'b', 'c'],
      ['x, y', 'say "hi"', 'l1\nl2'],
    ]);
  });

  it('detects comma, semicolon and tab', () => {
    expect(detectDelimiter('a,b,c\n1,2,3')).toBe(',');
    expect(detectDelimiter('a;b;c\n1,5;2,5;3')).toBe(';');
    expect(detectDelimiter('a\tb\tc\n1\t2\t3')).toBe('\t');
  });

  it('strips a UTF-8 BOM and reads Thai text', () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...enc('วันที่,หุ้น\n2024-01-02,AAPL')]);
    expect(readCsv(bytes)).toEqual([
      ['วันที่', 'หุ้น'],
      ['2024-01-02', 'AAPL'],
    ]);
  });

  it('falls back to TIS-620 (windows-874) when the bytes are not UTF-8', () => {
    // "ซื้อ" in TIS-620: ซ=0xAB ื=0xD7 ้=0xE9 อ=0xCD
    const bytes = new Uint8Array([0xab, 0xd7, 0xe9, 0xcd, 0x0a, 0x41]);
    expect(decodeCsv(bytes)).toBe('ซื้อ\nA');
  });

  it('reads semicolon files with decimal commas as text', () => {
    expect(readCsv(enc('d;p\n01/02/2024;12,50\n'))).toEqual([
      ['d', 'p'],
      ['01/02/2024', '12,50'],
    ]);
  });
});

describe('xlsx reading', () => {
  async function workbook(): Promise<ArrayBuffer> {
    const wb = new ExcelJS.Workbook();
    const a = wb.addWorksheet('Notes');
    a.addRow(['x']);
    const ws = wb.addWorksheet('Transactions');
    ws.addRow(['Date', 'Symbol', 'Units', 'Formula', 'Text']);
    ws.addRow([new Date(Date.UTC(2024, 0, 2)), 'AAPL', 1.5, { formula: 'A1+1', result: 3 }, '=cmd()']);
    return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
  }

  it('returns sheets as grids with dates and numbers kept typed', async () => {
    const sheets = await readXlsx(await workbook());
    expect(sheets.map((s) => s.name)).toEqual(['Notes', 'Transactions']);
    const row = sheets[1]!.rows[1]!;
    expect(row[0]).toBeInstanceOf(Date);
    expect(row[1]).toBe('AAPL');
    expect(row[2]).toBe(1.5);
    expect(row[3]).toBe(3); // the stored result; a formula is never evaluated
    expect(row[4]).toBe('cmd()'); // a leading = on a text cell is removed
  });

  it('picks the Transactions sheet first', async () => {
    const file = await loadSpreadsheet({
      name: 'x.xlsx',
      size: 10,
      arrayBuffer: async () => await workbook(),
    });
    expect(defaultSheetIndex(file.sheets)).toBe(1);
  });
});

describe('limits and sanitising', () => {
  it('rejects oversized and unsupported files', async () => {
    await expect(
      loadSpreadsheet({ name: 'a.csv', size: 25_000_000, arrayBuffer: async () => new ArrayBuffer(0) }),
    ).rejects.toMatchObject({
      code: 'TOO_LARGE',
    });
    await expect(
      loadSpreadsheet({ name: 'a.pdf', size: 10, arrayBuffer: async () => new ArrayBuffer(10) }),
    ).rejects.toMatchObject({
      code: 'UNSUPPORTED',
    });
  });

  it('strips leading formula characters from text', () => {
    expect(sanitizeText('=SUM(A1)')).toBe('SUM(A1)');
    expect(sanitizeText('+cmd')).toBe('cmd');
    expect(sanitizeText('@x')).toBe('x');
    expect(sanitizeText('  -evil')).toBe('evil');
    expect(sanitizeText('AAPL')).toBe('AAPL');
  });
});
