import type { DocType, SourceDocument } from '@/domain/types';

/**
 * A short, decodable path of what the reader did with a file, shown in Review's technical details so a report can be
 * traced back to the parser's choices. Computed from the stored document, so files read earlier get one too.
 *
 *   trace:<what>.<header>.<summary>.<rows>.<issues>
 *   what     parser, market, instrument: 3 digits, e.g. 323 = fund-note parser, Thai market, fund
 *   header   6 flags, 1 = found: taxInvoiceNo documentNo effectiveDate issueDate accountType accountNo
 *   summary  4 flags, 1 = found: buy sell feeExVat vat
 *   rows     count per type, e.g. B2S1 = 2 buys and 1 sell (O = any other type); 0 = no rows
 *   issues   rule + level (E error, W warn) + a if acknowledged, comma separated; 0 = none
 */
const PARSER_DIGIT: Partial<Record<DocType, string>> = {
  OFFSHORE_CONFIRMATION_NOTE: '1',
  TH_CONFIRMATION_NOTE: '2',
  MF_CONFIRMATION_NOTE: '3',
  OFFSHORE_MONTHLY_STATEMENT: '4',
  DEPOSIT_STATEMENT: '5',
};
const MARKET_DIGIT = { OFFSHORE: '1', TH: '2' } as const;
const INSTRUMENT_DIGIT = { STOCK: '1', OPTION: '2', FUND: '3' } as const;
const ROW_LETTER: Record<string, string> = { BUY: 'B', SEL: 'S' };

const flags = (...found: unknown[]): string => found.map((f) => (f ? '1' : '0')).join('');

export function traceCode(d: SourceDocument): string {
  const rows = d.parsedRows ?? [];
  const first = rows[0];
  const what = `${PARSER_DIGIT[d.docType] ?? '0'}${first ? MARKET_DIGIT[first.market] : '0'}${first ? INSTRUMENT_DIGIT[first.instrument] : '0'}`;
  const header = flags(d.taxInvoiceNo, d.documentNo, d.effectiveDate, d.issueDate, d.accountType, d.accountNoMasked);
  const s = d.summary;
  const summary = flags(s?.totalBuyTHB, s?.totalSellTHB, s?.totalFeeExVatTHB, s?.totalVatTHB);
  const counts = new Map<string, number>();
  for (const r of rows) {
    const k = ROW_LETTER[r.type] ?? 'O';
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const rowPart = rows.length ? [...counts].map(([k, n]) => `${k}${n}`).join('') : '0';
  const issues = d.validation.issues.length
    ? d.validation.issues.map((i) => `${i.rule}${i.level[0]}${i.ackAt ? 'a' : ''}`).join(',')
    : '0';
  return `trace:${what}.${header}.${summary}.${rowPart}.${issues}`;
}

/** The same path spelled out, shown beside the code so nobody has to remember the key. */
export const TRACE_LEGEND =
  'what=parser·market·instrument (parser 1 OS 2 TH 3 fund 4 stmt 5 deposit; market 1 OFFSHORE 2 TH; instrument 1 stock 2 option 3 fund) · ' +
  'header=invoiceNo docNo effective issue acctType acctNo · summary=buy sell fee vat · rows=B buy S sell O other · issues=rule+E/W(+a acked)';
