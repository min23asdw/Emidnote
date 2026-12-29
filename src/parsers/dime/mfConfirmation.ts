import type { DocSummary, RawPage, ValidationIssue } from '@/domain/types';
import { findLabel, pageText, valueForLabel } from '../geometry';
import { Decimal, decStr, isAmount } from '../numbers';
import type { DocParser, ParseResult, ParsedTransaction } from '../types';
import { extractHeader } from './header';
import { cellItems, readTableRows, type ColumnSpec, type RowWindow, type TableLayout, type TableRows } from './table';
import { buildTransaction, presentFields } from './rows';
import { MF_PARSER_VERSION } from '../versions';

/**
 * KKP Dime! mutual-fund (กองทุนรวม) confirmation note / receipt / tax invoice, e.g. `DIMEMF…`. One line per order,
 * THB only, one VAT-inclusive fee column. Fund units are booked as Thai-market rows (market TH, instrument FUND), so
 * they sit with Thai stocks and share their tax treatment: gains on units are not taxed (see src/domain/tax).
 *
 * Order types: SUB (subscription) and SWI (switch in) open units like BUY; RED (redemption) and SWO (switch out)
 * close them like SEL. The note prints no settlement date, so the effective date stands in for it.
 *
 * "Total Amount" equals units × NAV on the real note, i.e. it is the gross value of the units and the fee is charged
 * on top (the SEC's own worked example does the same). So gross = the printed Total Amount, and the net cash is
 * derived as gross ± fee, which is also what the ledger counts as cost.
 */
export const MF_CN_PARSER_ID = 'dime.mf.cn';
const VERSION = MF_PARSER_VERSION;

type Col = 'orderId' | 'type' | 'fund' | 'unit' | 'nav' | 'amount' | 'fee';

const COLUMNS: readonly ColumnSpec<Col>[] = [
  { key: 'orderId', header: 'Order ID' },
  { key: 'type', header: 'Transaction Type' },
  { key: 'fund', header: 'Fund Name' },
  { key: 'unit', header: 'Units' },
  { key: 'nav', header: 'NAV/Unit' },
  { key: 'amount', header: 'Total Amount' },
  { key: 'fee', header: 'Fee Include Vat' },
];

const ORDER_ID_RE = /^\d{10,}$/;
const TYPE_RE = /^(SUB|RED|SWI|SWO)$/;
const BUY_TYPES = new Set(['SUB', 'SWI']);

const SUMMARY_LABELS: readonly [string, RegExp][] = [
  ['sub', /^Total Subscription$/],
  ['swi', /^Total Switch in$/],
  ['red', /^Total Redemption$/],
  ['swo', /^Total Switch out$/],
  ['feeEx', /^Total Fee \(Exclude VAT\)$/],
  ['vat', /^Total Vat$/i],
];
const LABEL_MIN_X = 300;
const VALUE_MIN_X = 480;

export function detectMf(pages: readonly RawPage[]): number {
  const text = pageText(pages);
  // A statement or other fund paper can mention "Mutual Fund" and "Fund Name" too: only a confirmation note counts.
  if (!/Confirmation Note/.test(text)) return 0;
  const hits = [/DIMEMF\d{14}/, /Fund Name/, /NAV\/Unit/, /Mutual Fund/, /Total Subscription/].filter((re) =>
    re.test(text),
  ).length;
  return hits / 5;
}

/** The fund name: every item in the Fund Name column of this row, top to bottom (a long name wraps), joined by a space. */
function fundName(page: RawPage, layout: TableLayout<Col>, row: RowWindow): string | undefined {
  const name = cellItems(page, layout, row, 'fund') // already ordered by y, then x
    .map((i) => i.str)
    .join(' ')
    .trim();
  return name || undefined;
}

function amountCell(page: RawPage, layout: TableLayout<Col>, row: RowWindow, key: Col): string | undefined {
  const s = cellItems(page, layout, row, key)
    .filter((i) => Math.abs(i.y - row.anchor.y) < 3 && isAmount(i.str))
    .sort((a, b) => a.x - b.x)[0]?.str;
  return s === undefined ? undefined : decStr(s);
}

function parseRow(
  page: RawPage,
  layout: TableLayout<Col>,
  row: RowWindow,
  ctx: { taxInvoiceNo: string; tradeDate: string; lineIdx: number },
): { tx?: ParsedTransaction; issues: ValidationIssue[] } {
  const typeRaw = cellItems(page, layout, row, 'type')
    .filter((i) => Math.abs(i.y - row.anchor.y) < 3 && TYPE_RE.test(i.str))
    .map((i) => i.str)[0];
  const cells = presentFields({
    typeRaw,
    symbol: fundName(page, layout, row),
    units: amountCell(page, layout, row, 'unit'),
    nav: amountCell(page, layout, row, 'nav'),
    amount: amountCell(page, layout, row, 'amount'),
    fee: amountCell(page, layout, row, 'fee'),
  });
  if (!cells.ok) {
    return {
      issues: [
        {
          rule: 'P4',
          level: 'ERROR',
          rowIdx: ctx.lineIdx,
          message: `row ${row.anchor.str} missing: ${cells.missing.join(', ')}`,
        },
      ],
    };
  }
  const f = cells.values;
  const buy = BUY_TYPES.has(f.typeRaw);
  const net = new Decimal(f.amount)[buy ? 'plus' : 'minus'](f.fee).toFixed(2);
  return buildTransaction({
    taxInvoiceNo: ctx.taxInvoiceNo,
    lineIdx: ctx.lineIdx,
    orderId: row.anchor.str,
    market: 'TH',
    instrument: 'FUND',
    tradeDate: ctx.tradeDate,
    settlementDate: ctx.tradeDate,
    typeRaw: buy ? 'BUY' : 'SEL',
    symbol: f.symbol,
    units: f.units,
    unitPrice: f.nav,
    currency: 'THB',
    gross: { ccy: f.amount, thb: f.amount },
    feeInclVat: { ccy: f.fee, thb: f.fee },
    withholdingTax: { ccy: '0.00', thb: '0.00' },
    total: { ccy: net, thb: net },
    rowWarnings: [],
    source: { page: page.page, y: row.anchor.y },
  });
}

/** Page 2's order-type totals, folded into the common summary: buys = SUB + SWI, sells = RED + SWO. */
export function extractMfSummary(pages: readonly RawPage[]): { summary: DocSummary; issues: ValidationIssue[] } {
  const page = [...pages].reverse().find((p) => findLabel(p, /^Total Subscription$/, LABEL_MIN_X));
  if (!page) {
    return {
      summary: {},
      issues: [{ rule: 'P2', level: 'ERROR', message: 'summary page (Total Subscription) not found' }],
    };
  }
  const issues: ValidationIssue[] = [];
  const v: Record<string, string> = {};
  for (const [key, re] of SUMMARY_LABELS) {
    const label = findLabel(page, re, LABEL_MIN_X);
    const value = label ? valueForLabel(page, label, isAmount, { minX: VALUE_MIN_X }) : undefined;
    if (value) v[key] = decStr(value.str);
    else
      issues.push({ rule: 'P2', level: key === 'sub' ? 'ERROR' : 'WARN', message: `summary value not found: ${key}` });
  }
  const add = (a?: string, b?: string): string | undefined =>
    a === undefined && b === undefined ? undefined : new Decimal(a ?? 0).plus(b ?? 0).toFixed(2);
  const summary: DocSummary = {};
  const buy = add(v.sub, v.swi);
  const sell = add(v.red, v.swo);
  if (buy !== undefined) summary.totalBuyTHB = buy;
  if (sell !== undefined) summary.totalSellTHB = sell;
  if (v.feeEx !== undefined) summary.totalFeeExVatTHB = v.feeEx;
  if (v.vat !== undefined) summary.totalVatTHB = v.vat;
  return { summary, issues };
}

export function parseMf(pages: readonly RawPage[]): ParseResult {
  const { header, issues: headerIssues } = extractHeader(pages);
  const { summary, issues: summaryIssues } = extractMfSummary(pages);
  const { taxInvoiceNo, effectiveDate } = header;
  const table: TableRows<ParsedTransaction> =
    taxInvoiceNo && effectiveDate
      ? readTableRows(
          pages,
          { columns: COLUMNS, anchorKey: 'orderId', anchorRe: ORDER_ID_RE },
          (page, layout, row, lineIdx) =>
            parseRow(page, layout, row, { taxInvoiceNo, tradeDate: effectiveDate, lineIdx }),
        )
      : { rows: [], issues: [], rowsPerPage: {} };
  return {
    docType: 'MF_CONFIRMATION_NOTE',
    parserId: `${MF_CN_PARSER_ID}@${VERSION}`,
    parserVersion: VERSION,
    pageCount: pages.length,
    header,
    summary,
    rows: table.rows,
    issues: [...headerIssues, ...summaryIssues, ...table.issues],
    rowsPerPage: table.rowsPerPage,
  };
}

export const mfConfirmationParser: DocParser = {
  id: MF_CN_PARSER_ID,
  version: VERSION,
  docType: 'MF_CONFIRMATION_NOTE',
  detect: detectMf,
  parse: parseMf,
  probe: {
    header: true,
    table: { columns: COLUMNS, anchorKey: 'orderId', anchorRe: ORDER_ID_RE },
    summary: { labels: SUMMARY_LABELS, labelMinX: LABEL_MIN_X, valueMinX: VALUE_MIN_X },
  },
};
