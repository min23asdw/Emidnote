import type { DocSummary, RawPage, ValidationIssue, DecStr, ISODate } from '@/domain/types';
import { findLabel, groupLines, valueForLabel } from '../geometry';
import { decStr, isAmount } from '../numbers';
import { parseLongDate } from '../dates';

/** Summary values are right-aligned at x > 500 on every real file (spec §4.4). */
const VALUE_MIN_X = 480;
const LABEL_MIN_X = 300;

const SUMMARY_LABELS: readonly [keyof DocSummary, RegExp][] = [
  ['totalBuyTHB', /^Total Buy$/],
  ['totalSellTHB', /^Total Sell$/],
  ['totalFeeExVatTHB', /^Total Fee \(Exclude VAT\)$/],
  ['discountTHB', /^Discount$/],
  ['totalFeeAfterDiscountExVatTHB', /^Total Fee After Discount$/],
  ['totalVatTHB', /^Total VAT$/i],
  ['withholdingTaxTHB', /^Withholding Tax$/],
  ['netCustomerReceivedTHB', /^Net Customer Received$/],
  ['netCustomerPaidTHB', /^Net Customer Paid$/],
];

/** The summary is on the last page that carries "Total Buy" (page 2 or 3, never assumed). */
export function findSummaryPage(pages: readonly RawPage[]): RawPage | undefined {
  return [...pages].reverse().find((p) => findLabel(p, /^Total Buy$/, LABEL_MIN_X));
}

export function extractSummary(
  pages: readonly RawPage[],
  required: readonly (keyof DocSummary)[],
): { summary: DocSummary; issues: ValidationIssue[] } {
  const page = findSummaryPage(pages);
  const issues: ValidationIssue[] = [];
  if (!page) {
    return { summary: {}, issues: [{ rule: 'P2', level: 'ERROR', message: 'summary page (Total Buy) not found' }] };
  }
  const summary: DocSummary = {};
  for (const [key, re] of SUMMARY_LABELS) {
    const label = findLabel(page, re, LABEL_MIN_X);
    if (!label) continue;
    const value = valueForLabel(page, label, isAmount, { minX: VALUE_MIN_X });
    if (value) summary[key] = decStr(value.str);
    else issues.push({ rule: 'P2', level: 'WARN', message: `summary value not found: ${key}` });
  }
  for (const key of required) {
    if (summary[key] === undefined)
      issues.push({ rule: 'P2', level: 'ERROR', message: `summary field missing: ${key}` });
  }
  return { summary, issues };
}

const FX_RE = /THB\s*\/\s*USD\s*=\s*([\d.]+)/;
const AS_OF_RE = /as of\s+(\d{1,2}\s+[A-Za-z]+\s+\d{4})/;

/** "THB/USD = 32.4941" and "… BOT as of 22 August 2025" (spec §4.4). asOf is NOT the effective date. */
export function extractFxNote(pages: readonly RawPage[]): { rate: DecStr; asOf?: ISODate } | undefined {
  for (const page of [...pages].reverse()) {
    const lines = groupLines(page.items).map((l) => l.items.map((i) => i.str).join(' '));
    const rate = lines.map((t) => FX_RE.exec(t)?.[1]).find(Boolean);
    if (!rate) continue;
    const asOfRaw = lines.map((t) => AS_OF_RE.exec(t)?.[1]).find(Boolean);
    return { rate, asOf: asOfRaw ? parseLongDate(asOfRaw) : undefined };
  }
  return undefined;
}
