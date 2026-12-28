import type { ParseTrace, RawPage } from '@/domain/types';
import { normalizePages } from './normalize';
import type { DocParser, ParseResult } from './types';
import { offshoreConfirmationParser } from './dime/offshoreConfirmation';
import { thConfirmationParser } from './dime/thConfirmation';
import { mfConfirmationParser } from './dime/mfConfirmation';
import { monthlyStatementParser } from './dime/monthlyStatement';
import { depositStatementParser } from './kkp/depositStatement';
import { validateParse } from './validate';
import { buildParseTrace } from './trace';

/** Spec §4.7 registry. `dime.email.cancellation@1` takes email text, so it lives in src/email. */
export const PARSERS: readonly DocParser[] = [
  offshoreConfirmationParser,
  thConfirmationParser,
  mfConfirmationParser,
  monthlyStatementParser,
  depositStatementParser,
];

export const MIN_CONFIDENCE = 0.6;

export { CLASSIFIER_VERSION } from './versions';

export function selectParser(pages: readonly RawPage[]): DocParser | undefined {
  return scoreParsers(pages).chosen;
}

function scoreParsers(pages: readonly RawPage[]) {
  const scores = PARSERS.map((parser) => ({ parser, score: parser.detect(pages) }));
  const best = [...scores].sort((a, b) => b.score - a.score)[0];
  return { scores, chosen: best && best.score >= MIN_CONFIDENCE ? best.parser : undefined };
}

export type DocumentParse =
  | { kind: 'parsed'; result: ParseResult }
  | { kind: 'unsupported'; result: ParseResult }
  | { kind: 'unknown'; pageCount: number; trace?: ParseTrace };

/** Classify by content (never by file name, §4.1 step 5), parse, then validate (§4.5). Pure. */
export function parseDocument(rawPages: readonly RawPage[]): DocumentParse {
  const pages = normalizePages(rawPages);
  const { scores, chosen: parser } = scoreParsers(pages);
  if (!parser) {
    return { kind: 'unknown', pageCount: pages.length, trace: buildParseTrace(pages, scores, MIN_CONFIDENCE, undefined) };
  }
  const parsed = parser.parse(pages);
  const trace = (r: ParseResult) => buildParseTrace(pages, scores, MIN_CONFIDENCE, parser, r, r.issues);
  // Statements carry no trades: stored beside the ledger ('unsupported'), read by the Tax page.
  if (parser.docType === 'OFFSHORE_MONTHLY_STATEMENT' || parser.docType === 'DEPOSIT_STATEMENT') {
    return { kind: 'unsupported', result: { ...parsed, trace: trace(parsed) } };
  }
  const withIssues = { ...parsed, issues: [...parsed.issues, ...validateParse(parsed)] };
  return { kind: 'parsed', result: { ...withIssues, trace: trace(withIssues) } };
}

export type { DocParser, ParseResult, ParsedTransaction } from './types';
