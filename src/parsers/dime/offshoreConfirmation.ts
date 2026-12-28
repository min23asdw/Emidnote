import type { Money2, RawPage, ValidationIssue } from '@/domain/types';
import { pageText } from '../geometry';
import { decStr, isAmount } from '../numbers';
import { parseDmy } from '../dates';
import type { DocParser, ParseResult, ParsedTransaction } from '../types';
import { extractHeader } from './header';
import { extractFxNote, extractSummary } from './summary';
import { cellItems, readTableRows, type ColumnSpec, type TableLayout, type RowWindow, type TableRows } from './table';
import { buildTransaction, parseOccSymbol, presentFields } from './rows';

export const OFFSHORE_CN_PARSER_ID = 'dime.offshore.cn';
const VERSION = 1;

type Col = 'orderId' | 'settle' | 'type' | 'sec' | 'unit' | 'price' | 'ccy' | 'gross' | 'fee' | 'wht' | 'total';

const COLUMNS: readonly ColumnSpec<Col>[] = [
  { key: 'orderId', header: 'Order ID' },
  { key: 'settle', header: 'Settlement Date' },
  { key: 'type', header: 'Transaction Type' },
  { key: 'sec', header: 'Securities' },
  { key: 'unit', header: 'Unit' },
  { key: 'price', header: 'Unit Price' },
  { key: 'ccy', header: 'Currency' },
  { key: 'gross', header: 'Gross Amount' },
  { key: 'fee', header: 'Fee Include Vat' },
  { key: 'wht', header: 'Withholding Tax' },
  { key: 'total', header: 'Total Amount' },
];

const ORDER_ID_RE = /^\d{4,}$/;
const TICKER_RE = /^[A-Z][A-Z0-9.-]{0,9}$/;
const MIC_RE = /^\[([A-Z]{4})\]$/;
const DATE_RE = /^\d{2}\/\d{2}\/\d{4}$/;

export function detectOffshore(pages: readonly RawPage[]): number {
  const text = pageText(pages);
  const hits = [/Confirmation Note/, /Tax Invoice/, /KKP Dime/, /DIMEOS\d{14}/, /Order ID/].filter((re) =>
    re.test(text),
  ).length;
  return /DIMETH\d{16}/.test(text) ? 0 : hits / 5;
}

/** Spec §4.3 step 4: in Gross/Fee/WHT/Total the first line is CCY, the second THB. */
function twoLine(page: RawPage, layout: TableLayout<Col>, row: RowWindow, key: Col, warn: string[]): Money2 | null {
  const values = cellItems(page, layout, row, key).filter((i) => isAmount(i.str));
  if (values.length === 0) return null;
  if (values.length !== 2) warn.push(`${key}: expected CCY and THB lines, found ${values.length}`);
  return { ccy: decStr(values[0]!.str), thb: values[1] ? decStr(values[1].str) : null };
}

function one(page: RawPage, layout: TableLayout<Col>, row: RowWindow, key: Col, re: RegExp): string | undefined {
  // Single-line cells share the Order ID baseline; pick the closest match in the window.
  return cellItems(page, layout, row, key)
    .filter((i) => re.test(i.str))
    .sort((a, b) => Math.abs(a.y - row.anchor.y) - Math.abs(b.y - row.anchor.y))[0]?.str;
}

function parseRow(
  page: RawPage,
  layout: TableLayout<Col>,
  row: RowWindow,
  ctx: { taxInvoiceNo: string; tradeDate: string; lineIdx: number },
): { tx?: ParsedTransaction; issues: ValidationIssue[] } {
  const warnings: string[] = [];
  const secItems = cellItems(page, layout, row, 'sec');
  const onLine = secItems.find((i) => Math.abs(i.y - row.anchor.y) < 2 && parseOccSymbol(i.str));
  const option = onLine ? parseOccSymbol(onLine.str) : undefined;
  const ticker = option ? option.occSymbol : secItems.find((i) => i.y < row.anchor.y - 1 && TICKER_RE.test(i.str))?.str;
  const mic = secItems.map((i) => MIC_RE.exec(i.str)?.[1]).find(Boolean);

  const settleRaw = one(page, layout, row, 'settle', DATE_RE);
  const typeRaw = one(page, layout, row, 'type', /^[A-Z]{3}$/);
  const units = one(page, layout, row, 'unit', /^[\d,]+\.\d+$/);
  const price = one(page, layout, row, 'price', /^[\d,]+\.\d+$/);
  const currency = one(page, layout, row, 'ccy', /^[A-Z]{3}$/);
  const gross = twoLine(page, layout, row, 'gross', warnings);
  const fee = twoLine(page, layout, row, 'fee', warnings);
  const wht = twoLine(page, layout, row, 'wht', warnings);
  const total = twoLine(page, layout, row, 'total', warnings);
  const settlementDate = settleRaw ? parseDmy(settleRaw) : undefined;

  const cells = presentFields({ ticker, settlementDate, typeRaw, units, price, currency, gross, fee, wht, total });
  if (!cells.ok) {
    return {
      issues: [
        {
          rule: 'P4',
          level: 'ERROR',
          rowIdx: ctx.lineIdx,
          message: `row ${row.anchor.str} (page ${page.page}) missing: ${cells.missing.join(', ')}`,
        },
      ],
    };
  }
  if (!option && !mic) warnings.push('no [MIC] line under the ticker');
  const issues: ValidationIssue[] = warnings.map((w) => ({
    rule: 'P5',
    level: 'WARN',
    rowIdx: ctx.lineIdx,
    message: w,
  }));
  const f = cells.values;
  const built = buildTransaction({
    taxInvoiceNo: ctx.taxInvoiceNo,
    lineIdx: ctx.lineIdx,
    orderId: row.anchor.str,
    market: 'OFFSHORE',
    tradeDate: ctx.tradeDate,
    settlementDate: f.settlementDate,
    typeRaw: f.typeRaw,
    symbol: f.ticker,
    exchangeMic: mic,
    option,
    units: f.units,
    unitPrice: f.price,
    currency: f.currency,
    gross: f.gross,
    feeInclVat: f.fee,
    withholdingTax: f.wht,
    total: f.total,
    rowWarnings: warnings,
    source: { page: page.page, y: row.anchor.y },
  });
  return { tx: built.tx, issues: [...issues, ...built.issues] };
}

export function parseOffshore(pages: readonly RawPage[]): ParseResult {
  const { header, issues: headerIssues } = extractHeader(pages);
  const { summary, issues: summaryIssues } = extractSummary(pages, ['totalBuyTHB', 'totalSellTHB', 'totalVatTHB']);
  const fx = extractFxNote(pages);
  const { taxInvoiceNo, effectiveDate } = header;
  const table: TableRows<ParsedTransaction> =
    taxInvoiceNo && effectiveDate
      ? readTableRows(
          pages,
          { columns: COLUMNS, extraHeaderLines: ['CCY', 'THB'], anchorKey: 'orderId', anchorRe: ORDER_ID_RE },
          (page, layout, row, lineIdx) =>
            parseRow(page, layout, row, { taxInvoiceNo, tradeDate: effectiveDate, lineIdx }),
        )
      : { rows: [], issues: [], rowsPerPage: {} };

  return {
    docType: 'OFFSHORE_CONFIRMATION_NOTE',
    parserId: `${OFFSHORE_CN_PARSER_ID}@${VERSION}`,
    parserVersion: VERSION,
    pageCount: pages.length,
    header,
    summary,
    ...(fx ? { fxNote: { ...fx, source: 'BOT_AVG_BUY_TT' as const } } : {}),
    rows: table.rows,
    issues: [...headerIssues, ...summaryIssues, ...table.issues],
    rowsPerPage: table.rowsPerPage,
  };
}

export const offshoreConfirmationParser: DocParser = {
  id: OFFSHORE_CN_PARSER_ID,
  version: VERSION,
  docType: 'OFFSHORE_CONFIRMATION_NOTE',
  detect: detectOffshore,
  parse: parseOffshore,
  probe: {
    header: true,
    table: { columns: COLUMNS, extraHeaderLines: ['CCY', 'THB'], anchorKey: 'orderId', anchorRe: ORDER_ID_RE },
  },
};
