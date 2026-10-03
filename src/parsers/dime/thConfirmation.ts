import type { RawPage, ValidationIssue } from '@/domain/types';
import { pageText } from '../geometry';
import { Decimal, decStr, isAmount } from '../numbers';
import { parseDmy } from '../dates';
import type { DocParser, ParseResult, ParsedTransaction } from '../types';
import { extractHeader } from './header';
import { extractSummary } from './summary';
import { cellItems, detectTable, rowWindows, type ColumnSpec, type RowWindow, type TableLayout } from './table';
import { buildTransaction } from './rows';

export const TH_CN_PARSER_ID = 'dime.th.cn';
const VERSION = 1;

type Col = 'orderNo' | 'settle' | 'type' | 'sec' | 'unit' | 'price' | 'gross' | 'fee' | 'vat' | 'total';

// Spec §4.3.1: one line per row, THB only, separate Fee*/VAT columns, no WHT column.
const COLUMNS: readonly ColumnSpec<Col>[] = [
  { key: 'orderNo', header: 'Order No.' },
  { key: 'settle', header: 'Settlement Date' },
  { key: 'type', header: 'Transaction Type' },
  { key: 'sec', header: 'Securities' },
  { key: 'unit', header: 'Units' },
  { key: 'price', header: 'Price/Share' },
  { key: 'gross', header: 'Gross Amount' },
  { key: 'fee', header: 'Fee*' },
  { key: 'vat', header: 'VAT' },
  { key: 'total', header: 'Total Amount' },
];

const ORDER_NO_RE = /^\d{8,}$/;
const DATE_RE = /^\d{2}\/\d{2}\/\d{4}$/;
const SYMBOL_RE = /^[A-Z0-9][A-Z0-9.&-]{0,14}$/;

export function detectThai(pages: readonly RawPage[]): number {
  const text = pageText(pages);
  const hits = [/Confirmation Note/, /Tax Invoice/, /KKP Dime/, /DIMETH\d{16}/, /Order No\./].filter((re) =>
    re.test(text),
  ).length;
  return hits / 5;
}

function cell(page: RawPage, layout: TableLayout<Col>, row: RowWindow, key: Col, re: RegExp): string | undefined {
  return cellItems(page, layout, row, key)
    .filter((i) => Math.abs(i.y - row.anchor.y) < 3 && re.test(i.str))
    .sort((a, b) => a.x - b.x)[0]?.str;
}

function parseRow(
  page: RawPage,
  layout: TableLayout<Col>,
  row: RowWindow,
  ctx: { taxInvoiceNo: string; tradeDate: string; lineIdx: number },
): { tx?: ParsedTransaction; issues: ValidationIssue[] } {
  const amount = (key: Col): string | undefined => {
    const s = cell(page, layout, row, key, /./);
    return s !== undefined && isAmount(s) ? decStr(s) : undefined;
  };
  const settleRaw = cell(page, layout, row, 'settle', DATE_RE);
  const fields = {
    settlementDate: settleRaw ? parseDmy(settleRaw) : undefined,
    typeRaw: cell(page, layout, row, 'type', /^[A-Z]{3}$/),
    symbol: cell(page, layout, row, 'sec', SYMBOL_RE),
    units: amount('unit'),
    price: amount('price'),
    gross: amount('gross'),
    fee: amount('fee'),
    vat: amount('vat'),
    total: amount('total'),
  };
  const missing = Object.entries(fields)
    .filter(([, v]) => v === undefined)
    .map(([k]) => k);
  if (missing.length > 0) {
    return {
      issues: [
        {
          rule: 'P4',
          level: 'ERROR',
          rowIdx: ctx.lineIdx,
          message: `row ${row.anchor.str} missing: ${missing.join(', ')}`,
        },
      ],
    };
  }
  const f = fields as { [K in keyof typeof fields]: NonNullable<(typeof fields)[K]> };
  const feeInclVat = new Decimal(f.fee).plus(f.vat).toFixed(2);
  return buildTransaction({
    taxInvoiceNo: ctx.taxInvoiceNo,
    lineIdx: ctx.lineIdx,
    orderId: row.anchor.str,
    market: 'TH',
    tradeDate: ctx.tradeDate,
    settlementDate: f.settlementDate,
    typeRaw: f.typeRaw,
    symbol: f.symbol,
    units: f.units,
    unitPrice: f.price,
    currency: 'THB',
    gross: { ccy: f.gross, thb: f.gross },
    feeInclVat: { ccy: feeInclVat, thb: feeInclVat },
    feeBreakdownTH: { feeExVat: f.fee, vat: f.vat },
    withholdingTax: { ccy: '0.00', thb: '0.00' },
    total: { ccy: f.total, thb: f.total },
    rowWarnings: [],
    source: { page: page.page, y: row.anchor.y },
  });
}

export function parseThai(pages: readonly RawPage[]): ParseResult {
  const { header, issues: headerIssues } = extractHeader(pages);
  const { summary, issues: summaryIssues } = extractSummary(pages, ['totalBuyTHB', 'totalSellTHB', 'totalVatTHB']);
  const issues: ValidationIssue[] = [...headerIssues, ...summaryIssues];
  const rows: ParsedTransaction[] = [];
  const rowsPerPage: Record<number, number> = {};

  if (header.taxInvoiceNo && header.effectiveDate) {
    for (const page of pages) {
      const layout = detectTable(page, COLUMNS);
      if (!layout) continue;
      for (const row of rowWindows(page, layout, 'orderNo', ORDER_NO_RE)) {
        const r = parseRow(page, layout, row, {
          taxInvoiceNo: header.taxInvoiceNo,
          tradeDate: header.effectiveDate,
          lineIdx: rows.length,
        });
        issues.push(...r.issues);
        if (r.tx) {
          rows.push(r.tx);
          rowsPerPage[page.page] = (rowsPerPage[page.page] ?? 0) + 1;
        }
      }
    }
  }
  return {
    docType: 'TH_CONFIRMATION_NOTE',
    parserId: `${TH_CN_PARSER_ID}@${VERSION}`,
    parserVersion: VERSION,
    pageCount: pages.length,
    header,
    summary,
    rows,
    issues,
    rowsPerPage,
  };
}

export const thConfirmationParser: DocParser = {
  id: TH_CN_PARSER_ID,
  version: VERSION,
  docType: 'TH_CONFIRMATION_NOTE',
  detect: detectThai,
  parse: parseThai,
};
