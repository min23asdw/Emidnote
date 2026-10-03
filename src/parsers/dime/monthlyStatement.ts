import type { RawPage } from '@/domain/types';
import { pageText } from '../geometry';
import type { DocParser, ParseResult } from '../types';

export const MONTHLY_PARSER_ID = 'dime.offshore.monthly';
const VERSION = 0;

/**
 * Placeholder (task 12b, after M1): classification only so statements are stored as `unsupported` instead of
 * failing. The holdings parser lands with the reconcile feature.
 */
export const monthlyStatementParser: DocParser = {
  id: MONTHLY_PARSER_ID,
  version: VERSION,
  docType: 'OFFSHORE_MONTHLY_STATEMENT',
  detect: (pages: readonly RawPage[]) =>
    /Offshore Securities Account Monthly Statement/.test(pageText(pages.slice(0, 1))) ? 0.95 : 0,
  parse: (pages: readonly RawPage[]): ParseResult => ({
    docType: 'OFFSHORE_MONTHLY_STATEMENT',
    parserId: `${MONTHLY_PARSER_ID}@${VERSION}`,
    parserVersion: VERSION,
    pageCount: pages.length,
    header: {},
    rows: [],
    issues: [],
  }),
};
