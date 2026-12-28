import type { RawPage, ValidationIssue } from '@/domain/types';
import { findLabel, valueForLabel } from '../geometry';
import { parseDmy } from '../dates';
import type { ParsedHeader } from '../types';

// MF: mutual-fund notes (DIMEMF + yyyymmdd + 6 digits) carry a document number like "DN 202612043771".
const INVOICE_RE = /^DIME(OS\d{14}|TH\d{16}|MF\d{14})$/;
const DOC_NO_RE = /^(\d{16}|TH\d{16}|DN ?\d{12})$/;
const DATE_RE = /^\d{2}\/\d{2}\/\d{4}$/;

/** The header labels read from page 1 and the shape of value each accepts. Also what the parse trace probes. */
export interface HeaderFieldSpec {
  name: 'taxInvoiceNo' | 'documentNo' | 'effectiveDate' | 'issueDate' | 'accountType' | 'accountNo';
  label: string;
  accept: (s: string) => boolean;
}
export const HEADER_FIELDS: readonly HeaderFieldSpec[] = [
  { name: 'taxInvoiceNo', label: 'Tax Invoice No.', accept: (s) => INVOICE_RE.test(s) },
  { name: 'documentNo', label: 'No.', accept: (s) => DOC_NO_RE.test(s) },
  { name: 'effectiveDate', label: 'Effective Date', accept: (s) => DATE_RE.test(s) },
  { name: 'issueDate', label: 'Issue Date', accept: (s) => DATE_RE.test(s) },
  { name: 'accountType', label: 'Account Type', accept: (s) => /[A-Za-z]/.test(s) },
  { name: 'accountNo', label: 'Account No.', accept: (s) => /^[\d-]{6,}$/.test(s) },
];

/** Keep the last 4 digits only (spec §4.2, §9.2). */
export function maskAccountNo(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  return `****${digits.slice(-4)}`;
}

/** Spec §4.2: English labels are the anchors; values sit up to 10pt above them. Reads page 1 only. */
export function extractHeader(pages: readonly RawPage[]): { header: ParsedHeader; issues: ValidationIssue[] } {
  const page = pages[0];
  const issues: ValidationIssue[] = [];
  if (!page) return { header: {}, issues: [{ rule: 'P0', level: 'ERROR', message: 'document has no pages' }] };

  const read = (spec: HeaderFieldSpec): string | undefined => {
    const lbl = findLabel(page, spec.label);
    return lbl ? valueForLabel(page, lbl, spec.accept)?.str : undefined;
  };
  const pick = (name: HeaderFieldSpec['name']): string | undefined => read(HEADER_FIELDS.find((f) => f.name === name)!);

  const taxInvoiceNo = pick('taxInvoiceNo');
  const documentNo = pick('documentNo')?.replace(/^DN /, 'DN');
  const effRaw = pick('effectiveDate');
  const issRaw = pick('issueDate');
  const accountType = pick('accountType');
  const accountNo = pick('accountNo');

  const header: ParsedHeader = {
    taxInvoiceNo,
    documentNo,
    effectiveDate: effRaw ? parseDmy(effRaw) : undefined,
    issueDate: issRaw ? parseDmy(issRaw) : undefined,
    accountType,
    accountNoMasked: accountNo ? maskAccountNo(accountNo) : undefined,
  };

  for (const [field, value] of [
    ['taxInvoiceNo', header.taxInvoiceNo],
    ['effectiveDate', header.effectiveDate],
    ['issueDate', header.issueDate],
  ] as const) {
    if (!value) issues.push({ rule: 'P1', level: 'ERROR', message: `header field not found: ${field}` });
  }
  // documentNo is optional: some notes (e.g. fund confirmations) print none, and it only backs up the invoice number.
  // A missing one must not raise P1, which the review screen reports as "could not read the file fully".

  // Spec §4.2 cross-check: the invoice number embeds the issue date, and so does the document number.
  const invDate = header.taxInvoiceNo?.slice(6, 14);
  const issCompact = header.issueDate?.replace(/-/g, '');
  // A fund note's DN number is dated when the e-mail went out, not the trade (checked against nothing).
  const docDate = header.documentNo?.startsWith('DN') ? undefined : header.documentNo?.replace(/^TH/, '').slice(0, 8);
  if (invDate && issCompact && invDate !== issCompact) {
    issues.push({ rule: 'H1', level: 'WARN', message: 'tax invoice number date differs from issue date' });
  }
  if (invDate && docDate && invDate !== docDate) {
    issues.push({ rule: 'H1', level: 'WARN', message: 'document number date differs from tax invoice number' });
  }
  return { header, issues };
}
