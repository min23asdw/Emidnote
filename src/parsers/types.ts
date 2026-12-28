import type {
  DocSummary,
  DocType,
  ISODate,
  RawPage,
  StatementSummary,
  DepositStatement,
  Transaction,
  ValidationIssue,
  DecStr,
  ParseTrace,
} from '@/domain/types';

/** A parsed row before it is tied to a stored SourceDocument. */
export type ParsedTransaction = Omit<Transaction, 'documentId'>;

export interface ParsedHeader {
  taxInvoiceNo?: string;
  documentNo?: string;
  effectiveDate?: ISODate;
  issueDate?: ISODate;
  accountType?: string;
  accountNoMasked?: string;
}

export interface ParseResult {
  docType: DocType;
  parserId: string;
  parserVersion: number;
  pageCount: number;
  header: ParsedHeader;
  summary?: DocSummary;
  fxNote?: { rate: DecStr; asOf?: ISODate; source: 'BOT_AVG_BUY_TT' };
  rows: ParsedTransaction[];
  /** Parser findings (missing fields, unreadable rows). Validation rules are added by validate(). */
  issues: ValidationIssue[];
  /** M6: monthly statement summary (dividends to date, as-of date, BOT rate). */
  statement?: StatementSummary;
  /** M9: deposit account statement (Dime! Save / FCD). */
  deposit?: DepositStatement;
  /** Data-row count per page, so multi-page tables can be checked. */
  rowsPerPage?: Record<number, number>;
  /** What the reader did, with no file content in it (src/parsers/trace.ts). Added by parseDocument. */
  trace?: ParseTrace;
}

/** What a parser reads, for the parse trace to probe the same places and say what sat there. */
export interface ParserProbe {
  /** Page-1 header labels (src/parsers/dime/header.ts). */
  header?: boolean;
  table?: {
    columns: readonly { key: string; header: string }[];
    extraHeaderLines?: readonly string[];
    anchorKey: string;
    anchorRe: RegExp;
  };
  /** Summary labels with the x ranges the parser looks in (label column, value column). */
  summary?: { labels: readonly (readonly [string, RegExp])[]; labelMinX: number; valueMinX: number };
}

/** Spec §4.7. `parse` is pure: no I/O, no clock, no randomness. */
export interface DocParser {
  id: string;
  version: number;
  docType: DocType;
  detect(pages: readonly RawPage[]): number;
  parse(pages: readonly RawPage[]): ParseResult;
  probe?: ParserProbe;
}
