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
}

/** Spec §4.7. `parse` is pure: no I/O, no clock, no randomness. */
export interface DocParser {
  id: string;
  version: number;
  docType: DocType;
  detect(pages: readonly RawPage[]): number;
  parse(pages: readonly RawPage[]): ParseResult;
}
