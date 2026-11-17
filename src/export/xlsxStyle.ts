import type ExcelJS from 'exceljs';

/** Shared look of every sheet (spec §7.7): bold teal header, frozen first row, autofilter, real numbers and dates. */
export const HEADER_FILL = 'FF0F766E'; // primary teal
export const HEADER_FONT = 'FFFFFFFF';
export const MUTED_FONT = 'FF6B7280';

/** Decimal places → Excel number format (spec §7.7). */
export function numFmt(places: number): string {
  if (places === 7) return '0.0000000';
  return places === 0 ? '#,##0' : `#,##0.${'0'.repeat(places)}`;
}

/** Excel stores a date as a day number; a UTC midnight Date maps to the calendar day without a time-zone shift. */
export function excelDate(iso: string): Date | null {
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00Z`) : null;
}

/** Decimal string → number for the cell; the exact string is kept in the `Raw` sheet. */
export function num(v: string | null | undefined): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function styleHeader(ws: ExcelJS.Worksheet, columns: number): void {
  const header = ws.getRow(1);
  header.font = { bold: true, color: { argb: HEADER_FONT } };
  header.alignment = { vertical: 'middle', wrapText: true };
  header.height = 30;
  for (let c = 1; c <= columns; c++) {
    header.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
  }
  ws.views = [{ state: 'frozen', ySplit: 1, xSplit: 0 }];
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns } };
}

/** The workbook as a plain ArrayBuffer (Node gives a Buffer, browsers a Uint8Array), so a worker can transfer it. */
export async function workbookBuffer(wb: ExcelJS.Workbook): Promise<ArrayBuffer> {
  const out = (await wb.xlsx.writeBuffer()) as unknown as Uint8Array | ArrayBuffer;
  if (out instanceof ArrayBuffer) return out;
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
}
