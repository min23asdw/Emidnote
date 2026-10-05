import type { RawPage, StatementSummary } from '@/domain/types';
import { pageText } from '../geometry';
import type { DocParser, ParseResult } from '../types';
import { MONTHLY_PARSER_VERSION } from '../versions';
import { readCashAndTotal, readHoldings } from './statementHoldings';

export const MONTHLY_PARSER_ID = 'dime.offshore.monthly';
/**
 * Reads the statement summary — the date, the BOT rate and the cumulative gross dividends — so the Tax page has a
 * dividend source (spec §4.8 "Dividend / WHT"). Holdings for reconcile come later. A statement stored by an older
 * version is re-read when the same file is imported again (see versions.ts).
 */
export { MONTHLY_PARSER_VERSION };

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const num = (s: string) => s.replace(/,/g, '');

/** "As of 30 September 2025" (the English half of "ข้อมูล ณ 30 กันยายน 2568 / As of …"). */
function asOfFrom(text: string): string | undefined {
  const m = /As of\s+(\d{1,2})\s+([A-Z][a-z]+)\s+(\d{4})/.exec(text);
  const month = m ? MONTHS.indexOf(m[2]!) + 1 : 0;
  if (!m || month === 0) return undefined;
  return `${m[3]}-${String(month).padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
}

/**
 * Page 1 of a statement, e.g. "( ไม่รวมเงินปันผลตั้งแต่ลงทุน 103.74 USD ≈ 3,333.89 THB )" and "1 USD = 32.14 THB".
 * Footnote 5 of the statement: dividends are counted from the start of the account, without deducting withholding
 * tax, i.e. gross. Pure, so it can be tested on text alone.
 */
export function readStatementSummary(text: string): StatementSummary | undefined {
  const asOf = asOfFrom(text);
  const div = /ไม่รวมเงินปันผลตั้งแต่ลงทุน\s*([\d,]+\.\d{2})\s*USD\s*≈\s*([\d,]+\.\d{2})\s*THB/.exec(text);
  if (!asOf || !div) return undefined;
  const fx = /1\s*USD\s*=\s*([\d,]+\.\d+)\s*THB/.exec(text);
  return {
    asOf,
    dividendsToDateUSD: num(div[1]!),
    dividendsToDateTHB: num(div[2]!),
    ...(fx ? { fxBot: num(fx[1]!) } : {}),
  };
}

const TITLE = /Offshore Securities Account Monthly Statement/;

/**
 * The first page of the offshore statement. Usually page 1, but December files open with a mutual-fund statement
 * ("Mutual Fund Account Monthly Statement") and the offshore one follows (found on the real files).
 */
const offshorePage = (pages: readonly RawPage[]): RawPage | undefined => pages.find((p) => TITLE.test(pageText([p])));

export const monthlyStatementParser: DocParser = {
  id: MONTHLY_PARSER_ID,
  version: MONTHLY_PARSER_VERSION,
  docType: 'OFFSHORE_MONTHLY_STATEMENT',
  detect: (pages: readonly RawPage[]) => (offshorePage(pages) ? 0.95 : 0),
  parse: (pages: readonly RawPage[]): ParseResult => {
    const page = offshorePage(pages);
    const summary = page ? readStatementSummary(pageText([page])) : undefined;
    // M9 (v2): cash, total and holdings from the offshore statement's own pages. Every page carries its section's
    // title; December files add a mutual-fund statement and some months a Thai securities one, with their own tables.
    const own = pages.filter((p) => TITLE.test(pageText([p])));
    const holdings = page ? readHoldings(own) : [];
    const statement =
      summary && page ? { ...summary, ...readCashAndTotal(page), ...(holdings.length ? { holdings } : {}) } : summary;
    return {
      docType: 'OFFSHORE_MONTHLY_STATEMENT',
      parserId: `${MONTHLY_PARSER_ID}@${MONTHLY_PARSER_VERSION}`,
      parserVersion: MONTHLY_PARSER_VERSION,
      pageCount: pages.length,
      header: statement ? { effectiveDate: statement.asOf } : {},
      rows: [],
      issues: statement
        ? []
        : [{ rule: 'P1', level: 'WARN', message: 'statement summary (date / dividends to date) not found' }],
      ...(statement ? { statement } : {}),
    };
  },
};
