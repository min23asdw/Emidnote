import ExcelJS from 'exceljs';
import { EXPORT_COLUMNS, EXPORT_EXTRA, type TxColumn } from './columns';
import { DOC_COLUMNS, type DocRow } from './docRows';
import type { TxRow } from './txRows';
import { excelDate, HEADER_FILL, HEADER_FONT, MUTED_FONT, num, numFmt, styleHeader, workbookBuffer } from './xlsxStyle';
import { addLedgerSheets } from './ledgerSheets';
import { runLedger } from '@/domain/lots';
import type { StatementSummary, Transaction } from '@/domain/types';
import { adjustForCorporateActions, type CorporateAction } from '@/domain/corporateActions';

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
  /**
   * Split questions the user has not answered yet: the gains for these stocks may be wrong. Listed on a first sheet
   * so it cannot be missed; `note` is the sentence to put above the rows, in the user's language.
   */
  pendingSplits?: { note: string; rows: { symbol: string; date: string; kind: 'SPLIT' | 'REVERSE' }[] };
}

function addPendingSheet(wb: ExcelJS.Workbook, p: NonNullable<WorkbookInput['pendingSplits']>): void {
  const ws = wb.addWorksheet('Pending');
  ws.columns = [
    { header: 'symbol', key: 'symbol', width: 12 },
    { header: 'date', key: 'date', width: 12 },
    { header: 'kind', key: 'kind', width: 10 },
    { header: p.note, key: 'note', width: 90 },
  ];
  for (const r of p.rows)
    ws.addRow({ symbol: r.symbol, date: r.date, kind: r.kind === 'SPLIT' ? 'split?' : 'reverse split?' });
  ws.getRow(1).font = { bold: true, color: { argb: HEADER_FONT } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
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

/**
 * The splits and ticker changes behind Positions / Lots / Realized. Transactions shows each note as printed, so
 * without this sheet a lot's share count there would not match the same lot in Lots.
 */
function addSplitsSheet(wb: ExcelJS.Workbook, actions: readonly CorporateAction[]): void {
  if (!actions.length) return;
  const ws = wb.addWorksheet('Splits');
  ws.columns = [
    { header: 'symbol', key: 'symbol', width: 12 },
    { header: 'newSymbol', key: 'newSymbol', width: 12 },
    { header: 'date', key: 'date', width: 12 },
    { header: 'oldShares', key: 'from', width: 10 },
    { header: 'newShares', key: 'to', width: 10 },
    { header: 'source', key: 'source', width: 22 },
    { header: 'dateUncertain', key: 'uncertain', width: 14 },
  ];
  for (const a of actions) {
    ws.addRow({
      symbol: a.symbol,
      newSymbol: a.newSymbol ?? '',
      date: a.date,
      from: a.split?.from ?? 1,
      to: a.split?.to ?? 1,
      // The user's own answers are written as ANSWER|… and REVERSE|…; the rest come from the monthly statements.
      source: /^(ANSWER|REVERSE)\|/.test(a.id) ? 'confirmed by you' : 'monthly statements',
      uncertain: a.uncertain ? 'yes' : '',
    });
  }
  ws.getRow(1).font = { bold: true, color: { argb: HEADER_FONT } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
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
  if (input.pendingSplits?.rows.length) addPendingSheet(wb, input.pendingSplits);
  addTransactions(wb, input);
  addDocuments(wb, input);
  if (input.transactions) {
    const adjusted = input.corporate
      ? adjustForCorporateActions(input.corporate.statements, input.transactions, new Set(input.corporate.ignored))
      : { transactions: input.transactions, actions: [] };
    addLedgerSheets(wb, runLedger({ ...adjusted, method: 'FIFO' }), input.labels);
    addSplitsSheet(wb, adjusted.actions);
  }
  addRaw(wb, input);
  addReadme(wb, input);
  return workbookBuffer(wb);
}
