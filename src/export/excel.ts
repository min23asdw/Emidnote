import ExcelJS from 'exceljs';
import { EXPORT_COLUMNS, EXPORT_EXTRA, type TxColumn } from './columns';
import { DOC_COLUMNS, type DocRow } from './docRows';
import type { TxRow } from './txRows';

/** Everything the workbook needs, as plain data (it is built in the export worker). */
export interface WorkbookInput {
  rows: TxRow[];
  docs: DocRow[];
  /** Column header text in the user's language, by column key. */
  labels: Record<string, string>;
  /** README sheet lines: [title, text] pairs. */
  readme: [string, string][];
  exportedAt: string;
}

const HEADER_FILL = 'FF0F766E'; // primary teal
const HEADER_FONT = 'FFFFFFFF';
const MUTED_FONT = 'FF6B7280';

/** Decimal places → Excel number format (spec §7.7). */
function numFmt(places: number): string {
  if (places === 7) return '0.0000000';
  return places === 0 ? '#,##0' : `#,##0.${'0'.repeat(places)}`;
}

/** Excel stores a date as a day number; a UTC midnight Date maps to the calendar day without a time-zone shift. */
function excelDate(iso: string): Date | null {
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00Z`) : null;
}

/** Decimal string → number for the cell; the exact string is kept in the `Raw` sheet. */
function num(v: string | null | undefined): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function styleHeader(ws: ExcelJS.Worksheet, columns: number): void {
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

function txCell(r: TxRow, c: TxColumn): ExcelJS.CellValue {
  const v = r[c.key];
  if (c.kind === 'num') return num(v as string | null);
  if (c.kind === 'date') return excelDate(v as string);
  return (v as string | undefined) ?? '';
}

function addTransactions(wb: ExcelJS.Workbook, input: WorkbookInput): void {
  const ws = wb.addWorksheet('Transactions');
  ws.columns = [
    ...EXPORT_COLUMNS.map((c) => ({
      header: input.labels[c.key] ?? c.key,
      key: c.key,
      width: Math.max(10, Math.round(c.width / 7)),
      style: c.kind === 'num' ? { numFmt: numFmt(c.places ?? 2) } : c.kind === 'date' ? { numFmt: 'dd/mm/yyyy' } : {},
    })),
    ...EXPORT_EXTRA.map((k) => ({ header: input.labels[k] ?? k, key: k, width: k === 'excludedReason' ? 20 : 16 })),
  ];
  for (const r of input.rows) {
    const row = ws.addRow([
      ...EXPORT_COLUMNS.map((c) => txCell(r, c)),
      r.excludedReason ?? '',
      r.manualOverride ? 'YES' : '',
      r.documentId,
      r.dedupeKey,
    ]);
    // Excluded rows stay visible but struck through, like the app (spec §8).
    if (r.excludedReason) row.font = { strike: true, color: { argb: MUTED_FONT } };
  }
  styleHeader(ws, EXPORT_COLUMNS.length + EXPORT_EXTRA.length);
}

const DOC_NUM = new Set<keyof DocRow>(['totalBuyTHB', 'totalSellTHB', 'totalFeeExVatTHB', 'totalVatTHB']);
const DOC_DATE = new Set<keyof DocRow>(['effectiveDate', 'issueDate']);

function addDocuments(wb: ExcelJS.Workbook, input: WorkbookInput): void {
  const ws = wb.addWorksheet('Documents');
  ws.columns = DOC_COLUMNS.map((k) => ({
    header: input.labels[`doc.${k}`] ?? k,
    key: k,
    width: k === 'fileName' ? 48 : k === 'sha256' ? 66 : k === 'issues' ? 30 : 16,
    style: DOC_NUM.has(k)
      ? { numFmt: '#,##0.00' }
      : DOC_DATE.has(k)
        ? { numFmt: 'dd/mm/yyyy' }
        : k === 'fxRate'
          ? { numFmt: '0.0000' }
          : {},
  }));
  for (const d of input.docs) {
    ws.addRow(
      DOC_COLUMNS.map((k) => {
        const v = d[k];
        if (DOC_NUM.has(k) || k === 'fxRate') return num(v as string | null);
        if (DOC_DATE.has(k)) return excelDate(v as string);
        return v;
      }),
    );
  }
  styleHeader(ws, DOC_COLUMNS.length);
}

/** Exact decimal strings, so no precision is lost to Excel's floating point (spec §7.7). */
const RAW_KEYS = [
  'id',
  'units',
  'unitPrice',
  'effectivePrice',
  'grossCcy',
  'grossThb',
  'feeCcy',
  'feeThb',
  'whtCcy',
  'whtThb',
  'totalCcy',
  'totalThb',
  'impliedFx',
] as const satisfies readonly (keyof TxRow)[];

function addRaw(wb: ExcelJS.Workbook, input: WorkbookInput): void {
  const ws = wb.addWorksheet('Raw');
  ws.columns = RAW_KEYS.map((k) => ({ header: k, key: k, width: k === 'id' ? 18 : 16, style: { numFmt: '@' } }));
  for (const r of input.rows) ws.addRow(RAW_KEYS.map((k) => r[k] ?? ''));
  styleHeader(ws, RAW_KEYS.length);
}

function addReadme(wb: ExcelJS.Workbook, input: WorkbookInput): void {
  const ws = wb.addWorksheet('README');
  ws.columns = [
    { header: 'EmidNote', key: 'a', width: 28 },
    { header: input.exportedAt, key: 'b', width: 100 },
  ];
  for (const line of input.readme) ws.addRow(line).alignment = { wrapText: true, vertical: 'top' };
  ws.getRow(1).font = { bold: true, color: { argb: HEADER_FONT } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
  ws.getColumn(1).font = { bold: true };
}

/** The workbook of spec §7.7, M3 part: Transactions, Documents, Raw, README. Later milestones add their sheets. */
export async function buildWorkbook(input: WorkbookInput): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'EmidNote';
  wb.created = new Date(input.exportedAt);
  addTransactions(wb, input);
  addDocuments(wb, input);
  addRaw(wb, input);
  addReadme(wb, input);
  // Node gives a Buffer, browsers a Uint8Array: return a plain ArrayBuffer so the worker can transfer it.
  const out = (await wb.xlsx.writeBuffer()) as unknown as Uint8Array | ArrayBuffer;
  if (out instanceof ArrayBuffer) return out;
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
}
