import type { RawPage, StatementSummary, ValidationIssue } from '@/domain/types';
import { parseLongDate } from '../dates';
import { pageText } from '../geometry';
import type { DocParser, ParseResult } from '../types';
import { MONTHLY_PARSER_VERSION } from '../versions';
import { stripGrouping as num } from '../numbers';
import { readCashAndTotal, readHoldingsWithIssues } from './statementHoldings';

/**
 * Reads the statement summary — the date, the BOT rate and the cumulative gross dividends — so the Tax page has a
 * dividend source (spec §4.8 "Dividend / WHT") — plus cash, total and holdings for reconcile. A statement stored by
 * an older version is re-read when the same file is imported again (see versions.ts).
 */
export const MONTHLY_PARSER_ID = 'dime.offshore.monthly';

const DIVIDEND = /ไม่รวมเงินปันผลตั้งแต่ลงทุน\s*([\d,]+\.\d{2})\s*USD\s*≈\s*([\d,]+\.\d{2})\s*THB/;

/** "As of 30 September 2025" (the English half of "ข้อมูล ณ 30 กันยายน 2568 / As of …"). */
function asOfFrom(text: string): string | undefined {
  const m = /As of\s+(\d{1,2}\s+[A-Z][a-z]+\s+\d{4})/.exec(text);
  return m ? parseLongDate(m[1]!) : undefined;
}

/**
 * Page 1 of a statement, e.g. "( ไม่รวมเงินปันผลตั้งแต่ลงทุน 103.74 USD ≈ 3,333.89 THB )" and "1 USD = 32.14 THB".
 * Footnote 5 of the statement: dividends are counted from the start of the account, without deducting withholding
 * tax, i.e. gross. Pure, so it can be tested on text alone.
 */
export function readStatementSummary(text: string): StatementSummary | undefined {
  const asOf = asOfFrom(text);
  const div = DIVIDEND.exec(text);
  if (!asOf) return undefined;
  // No dividend phrase = an account that never received a dividend: zero, not a reason to drop the other fields.
  const fx = /1\s*USD\s*=\s*([\d,]+\.\d+)\s*THB/.exec(text);
  return {
    asOf,
    dividendsToDateUSD: div ? num(div[1]!) : '0',
    dividendsToDateTHB: div ? num(div[2]!) : '0',
    ...(fx ? { fxBot: num(fx[1]!) } : {}),
  };
}

/** The dividend label is printed but its amounts did not parse (a layout change): not the same as "no dividends". */
export function dividendLabelUnreadable(text: string): boolean {
  return /ปันผลตั้งแต่ลงทุน/.test(text) && !DIVIDEND.test(text);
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
    const text = page ? pageText([page]) : '';
    const summary = page ? readStatementSummary(text) : undefined;
    const dividendIssues: ValidationIssue[] =
      summary && dividendLabelUnreadable(text)
        ? [{ rule: 'P1', level: 'WARN', message: 'dividends to date: label found but the amount could not be read' }]
        : [];
    // M9 (v2): cash, total and holdings from the offshore statement's own pages. Every page carries its section's
    // title; December files add a mutual-fund statement and some months a Thai securities one, with their own tables.
    const own = pages.filter((p) => TITLE.test(pageText([p])));
    const { holdings, issues: holdingIssues } = page ? readHoldingsWithIssues(own) : { holdings: [], issues: [] };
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
        ? [...dividendIssues, ...holdingIssues]
        : [{ rule: 'P1', level: 'WARN', message: 'statement summary (date / dividends to date) not found' }],
      ...(statement ? { statement } : {}),
    };
  },
};
