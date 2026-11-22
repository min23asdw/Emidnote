import Decimal from 'decimal.js';
import type { InvoiceCancellation, SourceDocument, Transaction, ValidationIssue } from '@/domain/types';
import { issueKey } from '@/db/repository';

/** Spec §10.3.3 groups: needs a decision · worth checking · for information (incl. handled). */
export type Severity = 'decide' | 'check' | 'info';

/** Spec §10.3.5 catalogue. */
export type ReviewKind = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I' | 'J' | 'K';

export type ReviewVariant =
  | 'OPEN'
  | 'MANUAL_VOID'
  | 'KEEP_BOTH'
  | 'CANCEL_DUPLICATE'
  | 'REISSUED'
  | 'UNKNOWN'
  | 'DISMISSED'
  | 'SUPERSEDED'
  | 'PENDING'
  | 'IGNORED'
  | 'UNSUPPORTED'
  | 'NOT_DIME'
  | 'PASSWORD'
  | 'CORRUPT';

export interface ReviewItem {
  /** Stable key, used in `/review?issue=`. */
  key: string;
  kind: ReviewKind;
  severity: Severity;
  handled: boolean;
  variant: ReviewVariant;
  /**
   * Documents involved, in the order the messages use them:
   * A/B/D/E → [the copy that counts, the copy that does not]; C → candidate files; others → [the document].
   */
  docIds: string[];
  cancellationId?: string;
  /** Validation issues the item stands for (F–I), so the UI can acknowledge them. */
  issues: ValidationIssue[];
  rowIdx?: number;
  /** What the item does to the numbers now: rows not counted because of it, and their THB total. */
  effect: { rows: number; thb: string };
  /** For sorting: newest first within a group. */
  date: string;
}

export interface ReviewInput {
  docs: readonly SourceDocument[];
  transactions: readonly Transaction[];
  cancellations: readonly InvoiceCancellation[];
}

const SEVERITY_ORDER: Record<Severity, number> = { decide: 0, check: 1, info: 2 };

const CHECK_RULES = new Set(['V1', 'V5', 'V6', 'P5', 'H1']);
const UNREADABLE_RULES = new Set(['V8', 'P1', 'P3', 'P4', 'V7']);

function excludedEffect(txs: readonly Transaction[], docId: string, reason: Transaction['excludedReason']) {
  const rows = txs.filter((t) => t.documentId === docId && t.excludedReason === reason);
  const thb = rows.reduce((a, t) => a.plus(t.total.thb ?? 0), new Decimal(0));
  return { rows: rows.length, thb: thb.toFixed(2) };
}

const NONE = { rows: 0, thb: '0.00' };

const isLive = (d: SourceDocument): boolean =>
  !d.ignoredAt &&
  (d.parseStatus === 'parsed' || d.parseStatus === 'needs_review') &&
  (d.role ?? 'PRIMARY') === 'PRIMARY' &&
  !d.voidedBy;

type KeyOf = Pick<ReviewItem, 'docIds' | 'issues'>;

/** keyOf: what the key is built from when not the item itself (a group of hundreds would make a huge URL). */
function make(item: Omit<ReviewItem, 'key' | 'severity'> & { severity: Severity }, keyOf: KeyOf = item): ReviewItem {
  const key = [
    item.kind,
    item.variant,
    keyOf.docIds.join('+'),
    item.cancellationId ?? '',
    item.rowIdx ?? '',
    keyOf.issues.map((i) => i.rule).join('.'),
  ]
    .filter((x) => x !== '')
    .join(':');
  return { ...item, key, severity: item.handled ? 'info' : item.severity };
}

/**
 * A/OPEN: documents whose rows repeat an earlier one. Every document that repeats the same earlier one is one item,
 * so one decision covers them all (a big import used to make one item per file, hundreds in a row).
 */
function openDuplicateItems({ docs, transactions }: ReviewInput, byId: Map<string, SourceDocument>): ReviewItem[] {
  const groups = new Map<string, SourceDocument[]>();
  for (const d of docs) {
    const owner = d.suspectedDuplicateOf;
    if (d.ignoredAt || !owner || !byId.has(owner)) continue;
    groups.set(owner, [...(groups.get(owner) ?? []), d]);
  }
  return [...groups].map(([owner, dups]) => {
    const sorted = [...dups].sort((a, b) => (b.issueDate ?? b.importedAt).localeCompare(a.issueDate ?? a.importedAt));
    const effects = sorted.map((d) => excludedEffect(transactions, d.id, 'SUSPECTED_DUPLICATE'));
    const thb = effects.reduce((a, e) => a.plus(e.thb), new Decimal(0));
    const docIds = [owner, ...sorted.map((d) => d.id)];
    const issues = sorted.flatMap((d) => d.validation.issues.filter((i) => i.rule === 'V9'));
    return make(
      {
        kind: 'A',
        variant: 'OPEN',
        severity: 'decide',
        handled: false,
        docIds,
        issues,
        effect: { rows: effects.reduce((a, e) => a + e.rows, 0), thb: thb.toFixed(2) },
        date: sorted[0]!.issueDate ?? sorted[0]!.importedAt,
      },
      sorted.length > 1 ? { docIds: [owner, 'many'], issues: issues.slice(0, 1) } : { docIds, issues },
    );
  });
}

function duplicateItems(input: ReviewInput, byId: Map<string, SourceDocument>): ReviewItem[] {
  const { docs, transactions } = input;
  const out: ReviewItem[] = openDuplicateItems(input, byId);
  for (const d of docs) {
    if (d.ignoredAt) continue;
    const date = d.issueDate ?? d.importedAt;
    if (d.manualVoid) {
      const kept = d.manualVoid.keptDocumentId;
      out.push(
        make({
          kind: 'A',
          variant: 'MANUAL_VOID',
          severity: 'info',
          handled: true,
          docIds: kept && byId.has(kept) ? [kept, d.id] : [d.id],
          issues: [],
          effect: excludedEffect(transactions, d.id, 'VOIDED'),
          date,
        }),
      );
    }
    if (d.duplicateResolution === 'KEEP_BOTH') {
      out.push(
        make({
          kind: 'A',
          variant: 'KEEP_BOTH',
          severity: 'info',
          handled: true,
          docIds: [d.id],
          issues: [],
          effect: NONE,
          date,
        }),
      );
    }
  }
  return out;
}

function noticeItems({ docs, transactions, cancellations }: ReviewInput): ReviewItem[] {
  const parsed = docs.filter((d) => !d.ignoredAt && d.taxInvoiceNo);
  return cancellations.map((c) => {
    if (c.status === 'RESOLVED') {
      const cancelled = parsed.filter((d) => d.voidedBy === c.id);
      const subject = cancelled.find((d) => (d.role ?? 'PRIMARY') === 'PRIMARY') ?? cancelled[0];
      const valid =
        c.kind === 'CANCEL_DUPLICATE'
          ? parsed.find((d) => d.taxInvoiceNo === c.duplicateOfInvoiceNo && isLive(d))
          : parsed.find(
              (d) =>
                isLive(d) &&
                d.effectiveDate === c.cancelledRef?.effectiveDate &&
                d.issueDate === c.replacementRef?.issueDate,
            );
      return make({
        kind: 'B',
        variant: c.kind === 'REISSUED' ? 'REISSUED' : 'CANCEL_DUPLICATE',
        severity: 'info',
        handled: false,
        docIds: [valid?.id, subject?.id].filter((x): x is string => !!x),
        cancellationId: c.id,
        issues: [],
        effect: subject ? excludedEffect(transactions, subject.id, 'VOIDED') : NONE,
        date: c.emailDate,
      });
    }
    // Unresolved: offer documents with the quoted invoice number or effective date as candidates.
    const candidates = parsed
      .filter(
        (d) =>
          !c.rejectedDocumentIds?.includes(d.id) &&
          ((c.cancelledInvoiceNo && d.taxInvoiceNo === c.cancelledInvoiceNo) ||
            (c.cancelledRef && d.effectiveDate === c.cancelledRef.effectiveDate)),
      )
      .map((d) => d.id);
    return make({
      kind: 'C',
      variant: c.dismissedAt ? 'DISMISSED' : c.kind === 'UNKNOWN' ? 'UNKNOWN' : 'OPEN',
      severity: 'decide',
      handled: !!c.dismissedAt,
      docIds: candidates,
      cancellationId: c.id,
      issues: [],
      effect: NONE,
      date: c.emailDate,
    });
  });
}

function copyItems({ docs }: ReviewInput, byId: Map<string, SourceDocument>): ReviewItem[] {
  const out: ReviewItem[] = [];
  for (const d of docs) {
    if (d.ignoredAt) continue;
    const date = d.issueDate ?? d.importedAt;
    if (d.role === 'REGENERATED' && d.supersededBy && byId.has(d.supersededBy)) {
      out.push(
        make({
          kind: 'D',
          variant: 'OPEN',
          severity: 'info',
          handled: false,
          docIds: [d.supersededBy, d.id],
          issues: [],
          effect: NONE,
          date,
        }),
      );
    }
    if (d.role === 'SUPERSEDED' && d.supersededBy && byId.has(d.supersededBy)) {
      out.push(
        make({
          kind: 'E',
          variant: 'SUPERSEDED',
          severity: 'info',
          handled: false,
          docIds: [d.supersededBy, d.id],
          issues: [],
          effect: NONE,
          date,
        }),
      );
    }
    if (d.role === 'REVISION_PENDING') {
      const primary = docs.find(
        (o) => o.id !== d.id && o.taxInvoiceNo === d.taxInvoiceNo && (o.role ?? 'PRIMARY') === 'PRIMARY',
      );
      const rows = d.parsedRows?.length ?? 0;
      out.push(
        make({
          kind: 'E',
          variant: 'PENDING',
          severity: 'decide',
          handled: false,
          docIds: primary ? [primary.id, d.id] : [d.id],
          issues: d.validation.issues.filter((i) => i.rule === 'V7'),
          effect: { rows, thb: '0.00' },
          date,
        }),
      );
    }
  }
  return out;
}

/** F–I: issues on the rows of documents that count. */
function validationItems({ docs }: ReviewInput): ReviewItem[] {
  const out: ReviewItem[] = [];
  for (const d of docs.filter(isLive)) {
    const date = d.issueDate ?? d.importedAt;
    const base = { docIds: [d.id], effect: NONE, date };
    const v2ByRow = new Map<number, ValidationIssue[]>();
    for (const i of d.validation.issues) {
      if (i.rule === 'V2') {
        v2ByRow.set(i.rowIdx ?? -1, [...(v2ByRow.get(i.rowIdx ?? -1) ?? []), i]);
      } else if (i.rule === 'V3' || i.rule === 'V3b' || i.rule === 'V4') {
        out.push(
          make({
            ...base,
            kind: 'G',
            variant: 'OPEN',
            severity: i.rule === 'V4' ? 'check' : 'decide',
            handled: !!i.ackAt,
            issues: [i],
          }),
        );
      } else if (CHECK_RULES.has(i.rule) || (i.rule === 'P2' && i.level === 'WARN')) {
        out.push(
          make({
            ...base,
            kind: 'H',
            variant: 'OPEN',
            severity: 'check',
            handled: !!i.ackAt,
            issues: [i],
            ...(i.rowIdx !== undefined ? { rowIdx: i.rowIdx } : {}),
          }),
        );
      } else if (UNREADABLE_RULES.has(i.rule) || (i.rule === 'P2' && i.level === 'ERROR')) {
        out.push(
          make({
            ...base,
            kind: 'I',
            variant: 'OPEN',
            severity: 'decide',
            handled: !!i.ackAt,
            issues: [i],
            ...(i.rowIdx !== undefined ? { rowIdx: i.rowIdx } : {}),
          }),
        );
      }
    }
    for (const [rowIdx, issues] of v2ByRow) {
      out.push(
        make({
          ...base,
          kind: 'F',
          variant: 'OPEN',
          severity: 'decide',
          handled: issues.every((i) => !!i.ackAt),
          issues,
          ...(rowIdx >= 0 ? { rowIdx } : {}),
        }),
      );
    }
  }
  return out;
}

/** J/K: files that are not (yet) part of the ledger. */
function fileItems({ docs }: ReviewInput): ReviewItem[] {
  return docs.flatMap((d): ReviewItem[] => {
    const base = { docIds: [d.id], issues: [], effect: NONE, date: d.importedAt };
    if (d.ignoredAt) return [make({ ...base, kind: 'J', variant: 'IGNORED', severity: 'info', handled: true })];
    // M6: a statement whose summary was read is in use (dividends on the Tax page), so there is nothing to tell.
    if (d.parseStatus === 'unsupported' && (d.statement || d.deposit)) return [];
    if (d.parseStatus === 'unsupported') {
      return [
        make({
          ...base,
          kind: 'J',
          variant: d.docType === 'UNKNOWN' ? 'NOT_DIME' : 'UNSUPPORTED',
          severity: 'info',
          handled: false,
        }),
      ];
    }
    if (d.parseStatus === 'failed') {
      return [
        make({
          ...base,
          kind: 'K',
          variant: d.failReason === 'PASSWORD' ? 'PASSWORD' : 'CORRUPT',
          severity: 'check',
          handled: false,
        }),
      ];
    }
    return [];
  });
}

/** Turn the stored ledger into the Review list (spec §10.3). Pure. */
export function buildReviewItems(input: ReviewInput): ReviewItem[] {
  const byId = new Map(input.docs.map((d) => [d.id, d]));
  const items = [
    ...duplicateItems(input, byId),
    ...noticeItems(input),
    ...copyItems(input, byId),
    ...validationItems(input),
    ...fileItems(input),
  ];
  return items.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || b.date.localeCompare(a.date));
}

export const issueKeysOf = (item: ReviewItem): string[] => item.issues.map(issueKey);

export function countBySeverity(items: readonly ReviewItem[]): Record<Severity, number> {
  return items.reduce<Record<Severity, number>>((acc, i) => ({ ...acc, [i.severity]: acc[i.severity] + 1 }), {
    decide: 0,
    check: 0,
    info: 0,
  });
}
