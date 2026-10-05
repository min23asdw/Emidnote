import ExcelJS from 'exceljs';
import { EXPORT_COLUMNS, EXPORT_EXTRA, type TxColumn } from './columns';
import { DOC_COLUMNS, type DocRow } from './docRows';
import type { TxRow } from './txRows';
import { excelDate, HEADER_FILL, HEADER_FONT, MUTED_FONT, num, numFmt, styleHeader } from './xlsxStyle';
import { addLedgerSheets } from './ledgerSheets';
import { runLedger } from '@/domain/lots';
import type { StatementSummary, Transaction } from '@/domain/types';
import { adjustForCorporateActions } from '@/domain/corporateActions';

/** Everything the workbook needs, as plain data (it is built in the export worker). */
export interface WorkbookInput {
  rows: TxRow[];
  docs: DocRow[];
  /** Column header text in the user's language, by column key. */
  labels: Record<string, string>;
  /** README sheet lines: [title, text] pairs. */
  readme: [string, string][];
  exportedAt: string;
  /** Counted and excluded transactions; when present, Positions / Lots / Realized / Checks are added (FIFO). */
  transactions?: Transaction[];
  /**
   * M9: monthly statement summaries and the corporate actions the user turned off, so the FIFO sheets apply the same
   * splits and ticker changes as the Tax page.
   */
  corporate?: { statements: StatementSummary[]; ignored: string[] };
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

/**
 * The workbook of spec §7.7: Transactions, Documents, Positions, Lots, Realized, Checks (M4), Raw, README. Dividends,
 * cash flows, remittance allocation, tax and FX sheets come with M6/M9.
 */
export async function buildWorkbook(input: WorkbookInput): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'EmidNote';
  wb.created = new Date(input.exportedAt);
  addTransactions(wb, input);
  addDocuments(wb, input);
  if (input.transactions)
    addLedgerSheets(
      wb,
      runLedger({
        ...(input.corporate
          ? adjustForCorporateActions(input.corporate.statements, input.transactions, new Set(input.corporate.ignored))
          : { transactions: input.transactions }),
        method: 'FIFO',
      }),
      input.labels,
    );
  addRaw(wb, input);
  addReadme(wb, input);
  // Node gives a Buffer, browsers a Uint8Array: return a plain ArrayBuffer so the worker can transfer it.
  const out = (await wb.xlsx.writeBuffer()) as unknown as Uint8Array | ArrayBuffer;
  if (out instanceof ArrayBuffer) return out;
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
}
