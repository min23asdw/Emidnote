import type { RawPage, ValidationIssue } from '@/domain/types';
import { findLabel, valueForLabel } from '../geometry';
import { parseDmy } from '../dates';
import type { ParsedHeader } from '../types';

// MF: mutual-fund notes (DIMEMF + yyyymmdd + 6 digits) carry a document number like "DN 202612043771".
const INVOICE_RE = /^DIME(OS\d{14}|TH\d{16}|MF\d{14})$/;
const DOC_NO_RE = /^(\d{16}|TH\d{16}|DN ?\d{12})$/;
const DATE_RE = /^\d{2}\/\d{2}\/\d{4}$/;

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

  const read = (label: string, accept: (s: string) => boolean): string | undefined => {
    const lbl = findLabel(page, label);
    return lbl ? valueForLabel(page, lbl, accept)?.str : undefined;
  };

  const taxInvoiceNo = read('Tax Invoice No.', (s) => INVOICE_RE.test(s));
  const documentNo = read('No.', (s) => DOC_NO_RE.test(s))?.replace(/^DN /, 'DN');
  const effRaw = read('Effective Date', (s) => DATE_RE.test(s));
  const issRaw = read('Issue Date', (s) => DATE_RE.test(s));
  const accountType = read('Account Type', (s) => /[A-Za-z]/.test(s));
  const accountNo = read('Account No.', (s) => /^[\d-]{6,}$/.test(s));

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
  if (!header.documentNo) issues.push({ rule: 'P1', level: 'WARN', message: 'header field not found: documentNo' });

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
