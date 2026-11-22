import type { DocRole, InvoiceCancellation, Transaction, ValidationIssue } from '@/domain/types';
import type { ParsedTransaction } from '@/parsers/types';
import { bangkokDate } from '@/parsers/dates';
import { canonicalTradeKey } from '@/domain/tradeKey';

/** What reconcile needs to know about a stored document. */
export interface LedgerDoc {
  id: string;
  taxInvoiceNo?: string;
  emailDate?: string;
  importedAt: string;
  effectiveDate?: string;
  issueDate?: string;
  parsedRows: readonly ParsedTransaction[];
  duplicateResolution?: 'KEEP_BOTH';
  /** M2: audit id of the user's "void this document" decision. */
  manualVoid?: string;
  /** M2: the user picked this copy among documents sharing its taxInvoiceNo. */
  preferredRevision?: boolean;
  /** The user's own spreadsheet import: a Dime document with the same trade wins over it without asking. */
  fromSheet?: boolean;
}

/** voidedBy value for documents the user voided in Review (spec §10.3.6). */
export const manualVoidId = (auditId: string): string => `manual:${auditId}`;

export interface DocOutcome {
  role: DocRole;
  supersededBy?: string;
  voidedBy?: string;
  suspectedDuplicateOf?: string;
  /** Ledger-level issues (V7, V9, V10); they replace the previous ledger issues on every run. */
  issues: ValidationIssue[];
}

export interface ReconcileResult {
  docs: Map<string, DocOutcome>;
  cancellations: InvoiceCancellation[];
  /** The materialised transaction table: rows of PRIMARY documents, with excludedReason set where not counted. */
  transactions: Transaction[];
}

const LEDGER_RULES = new Set(['V7', 'V9', 'V10']);
export const isLedgerIssue = (i: ValidationIssue): boolean => LEDGER_RULES.has(i.rule);

/**
 * Which of two documents came later. Dime's invoice numbers are a running sequence, so they break ties before the
 * import time does: files dropped together are saved in whatever order parallel workers finish.
 */
const chronological = (a: LedgerDoc, b: LedgerDoc): number =>
  (a.emailDate ?? '').localeCompare(b.emailDate ?? '') ||
  (a.taxInvoiceNo ?? '').localeCompare(b.taxInvoiceNo ?? '') ||
  a.importedAt.localeCompare(b.importedAt) ||
  a.id.localeCompare(b.id);

/** Everything the document says about its trades, without ids or page positions. */
function rowSignature(rows: readonly ParsedTransaction[]): string {
  return JSON.stringify(
    rows.map((r) => [
      r.orderId,
      r.settlementDate,
      r.type,
      r.symbol,
      r.units,
      r.unitPrice,
      r.gross,
      r.feeInclVat,
      r.withholdingTax,
      r.total,
    ]),
  );
}

/** Spec §4.6 document level: same taxInvoiceNo, different bytes → regenerated (same rows) or revision. */
function resolveInvoiceGroups(docs: readonly LedgerDoc[], out: Map<string, DocOutcome>): void {
  const groups = new Map<string, LedgerDoc[]>();
  for (const d of docs) {
    out.set(d.id, { role: 'PRIMARY', issues: [] });
    if (d.taxInvoiceNo) groups.set(d.taxInvoiceNo, [...(groups.get(d.taxInvoiceNo) ?? []), d]);
  }
  for (const group of groups.values()) {
    const chosen = group.find((d) => d.preferredRevision);
    if (chosen && group.length > 1) {
      // The user's choice wins; identical copies are regenerated, the others superseded by the choice.
      for (const d of group) {
        if (d === chosen) continue;
        const same = rowSignature(d.parsedRows) === rowSignature(chosen.parsedRows);
        out.set(d.id, { role: same ? 'REGENERATED' : 'SUPERSEDED', supersededBy: chosen.id, issues: [] });
      }
      continue;
    }
    const ordered = [...group].sort(chronological);
    let primary = ordered[0]!;
    for (const d of ordered.slice(1)) {
      if (rowSignature(d.parsedRows) === rowSignature(primary.parsedRows)) {
        out.set(d.id, { role: 'REGENERATED', supersededBy: primary.id, issues: [] });
      } else if (d.emailDate && primary.emailDate) {
        // Real revision: the copy e-mailed last wins (chronological order puts it here).
        out.set(primary.id, { role: 'SUPERSEDED', supersededBy: d.id, issues: [] });
        primary = d;
      } else {
        out.set(d.id, {
          role: 'REVISION_PENDING',
          issues: [
            {
              rule: 'V7',
              level: 'ERROR',
              message: 'same tax invoice number with different rows: choose the valid copy',
            },
          ],
        });
      }
    }
  }
}

function matchCancellation(c: InvoiceCancellation, docs: readonly LedgerDoc[]): string | undefined {
  if (c.kind === 'CANCEL_DUPLICATE' && c.cancelledInvoiceNo) {
    return docs.some((d) => d.taxInvoiceNo === c.cancelledInvoiceNo) ? c.cancelledInvoiceNo : undefined;
  }
  if (c.kind !== 'REISSUED' || !c.cancelledRef) return undefined;
  const { sentDate, effectiveDate } = c.cancelledRef;
  const isReplacement = (d: LedgerDoc): boolean =>
    !!c.replacementRef &&
    d.issueDate === c.replacementRef.issueDate &&
    (!d.emailDate || bangkokDate(d.emailDate) === c.replacementRef.sentDate);
  // Dime quotes the Bangkok date the e-mail was sent and the effective date of its trades (spec §4.6).
  let candidates = docs.filter(
    (d) =>
      d.effectiveDate === effectiveDate && d.emailDate && bangkokDate(d.emailDate) === sentDate && !isReplacement(d),
  );
  if (candidates.length === 0) {
    // PDFs dropped without e-mails: fall back to "same effective date, but not the replacement's issue date".
    const hasReplacement = docs.some((d) => d.effectiveDate === effectiveDate && isReplacement(d));
    candidates = hasReplacement
      ? docs.filter((d) => d.effectiveDate === effectiveDate && !d.emailDate && !isReplacement(d))
      : [];
  }
  const invoices = new Set(candidates.map((d) => d.taxInvoiceNo).filter((x): x is string => !!x));
  return invoices.size === 1 ? [...invoices][0] : undefined;
}

/** Spec §4.6 cancellations → voidedBy (V10). Unmatched notices stay UNRESOLVED and are retried next import. */
function applyCancellations(
  cancellations: readonly InvoiceCancellation[],
  docs: readonly LedgerDoc[],
  out: Map<string, DocOutcome>,
): InvoiceCancellation[] {
  return cancellations.map((c) => {
    const unresolved = (): InvoiceCancellation => {
      const { resolvedDocumentId: _drop, ...rest } = c;
      return { ...rest, status: 'UNRESOLVED' };
    };
    if (c.dismissedAt) return unresolved();
    // Documents the user rejected for this notice are never matched to it again.
    const pool = docs.filter((d) => !c.rejectedDocumentIds?.includes(d.id));
    const invoiceNo = c.manualDocumentId
      ? pool.find((d) => d.id === c.manualDocumentId)?.taxInvoiceNo
      : matchCancellation(c, pool);
    if (!invoiceNo) return unresolved();
    const targets = pool.filter((d) => d.taxInvoiceNo === invoiceNo);
    for (const d of targets) {
      const o = out.get(d.id)!;
      out.set(d.id, {
        ...o,
        voidedBy: c.id,
        issues: [
          ...o.issues,
          { rule: 'V10', level: 'WARN', message: 'cancelled by a Dime notice; rows are not counted' },
        ],
      });
    }
    const resolved = targets.find((d) => out.get(d.id)!.role === 'PRIMARY') ?? targets[0]!;
    return { ...c, status: 'RESOLVED' as const, resolvedDocumentId: resolved.id };
  });
}

/** M2: documents the user voided in Review. Applied after notices, so the user's decision wins. */
function applyManualVoids(docs: readonly LedgerDoc[], out: Map<string, DocOutcome>): void {
  for (const d of docs) {
    if (!d.manualVoid) continue;
    const o = out.get(d.id)!;
    out.set(d.id, {
      ...o,
      voidedBy: manualVoidId(d.manualVoid),
      issues: [
        ...o.issues.filter((i) => i.rule !== 'V10'),
        { rule: 'V10', level: 'WARN', message: 'voided by you in Review; rows are not counted' },
      ],
    });
  }
}

interface CrossInvoice {
  /** Rows of a later invoice that repeat an earlier one: not counted until Review decides (V9). */
  colliding: Set<string>;
  /** Spreadsheet rows a Dime document also has: the document counts, the sheet row does not. */
  covered: Set<string>;
}

/** Dime documents first (they own a trade before any sheet does), then by issue date. */
const ownerOrder = (a: LedgerDoc, b: LedgerDoc): number =>
  Number(!!a.fromSheet) - Number(!!b.fromSheet) ||
  (a.issueDate ?? '').localeCompare(b.issueDate ?? '') ||
  chronological(a, b);

/**
 * Spec §4.6/V9: the same trade on two live invoices. The later invoice's colliding rows wait for Review.
 * A spreadsheet row that a Dime document also has is simply covered by it, the same as at import time.
 */
function flagCrossInvoice(docs: readonly LedgerDoc[], out: Map<string, DocOutcome>): CrossInvoice {
  const live = docs.filter((d) => out.get(d.id)!.role === 'PRIMARY' && !out.get(d.id)!.voidedBy).sort(ownerOrder);
  const owner = new Map<string, LedgerDoc>();
  const colliding = new Set<string>();
  const covered = new Set<string>();
  for (const d of live) {
    const matches = d.parsedRows
      .map((r) => ({ r, other: owner.get(canonicalTradeKey(r.tradeKey)) }))
      .filter((x): x is { r: ParsedTransaction; other: LedgerDoc } => !!x.other);
    const byDime = d.fromSheet ? matches.filter((x) => !x.other.fromSheet) : [];
    if (d.duplicateResolution !== 'KEEP_BOTH') for (const { r } of byDime) covered.add(r.id);
    const clash = matches.filter((x) => !byDime.includes(x) && x.other.taxInvoiceNo !== d.taxInvoiceNo);
    const keepBoth =
      d.duplicateResolution === 'KEEP_BOTH' || clash.some((x) => x.other.duplicateResolution === 'KEEP_BOTH');
    if (clash.length > 0 && !keepBoth) {
      const other = clash[0]!.other;
      const o = out.get(d.id)!;
      out.set(d.id, {
        ...o,
        suspectedDuplicateOf: other.id,
        issues: [
          ...o.issues,
          {
            rule: 'V9',
            level: 'ERROR',
            message: `${clash.length} row(s) also appear on ${other.taxInvoiceNo ? `invoice ${other.taxInvoiceNo}` : 'another imported file'}: possible duplicate`,
          },
        ],
      });
      for (const { r } of clash) colliding.add(r.id);
    }
    for (const r of d.parsedRows) {
      const k = canonicalTradeKey(r.tradeKey);
      if (!owner.has(k)) owner.set(k, d);
    }
  }
  return { colliding, covered };
}

export function reconcile(docs: readonly LedgerDoc[], cancellations: readonly InvoiceCancellation[]): ReconcileResult {
  const out = new Map<string, DocOutcome>();
  resolveInvoiceGroups(docs, out);
  const resolvedCancellations = applyCancellations(cancellations, docs, out);
  applyManualVoids(docs, out);
  const { colliding, covered } = flagCrossInvoice(docs, out);

  const transactions: Transaction[] = [];
  for (const d of docs) {
    const o = out.get(d.id)!;
    if (o.role !== 'PRIMARY') continue;
    const seen = new Map<string, ParsedTransaction>();
    for (const r of d.parsedRows) {
      const prev = seen.get(r.dedupeKey);
      if (prev) {
        // Same order twice on one invoice: identical → drop silently; different → conflict for Review (V7).
        if (rowSignature([prev]) !== rowSignature([r])) {
          const cur = out.get(d.id)!;
          const v7: ValidationIssue = {
            rule: 'V7',
            level: 'ERROR',
            message: `order ${r.orderId} appears twice with different values`,
          };
          out.set(d.id, { ...cur, issues: [...cur.issues, v7] });
        }
        continue;
      }
      seen.set(r.dedupeKey, r);
      const excludedReason = o.voidedBy
        ? 'VOIDED'
        : colliding.has(r.id)
          ? 'SUSPECTED_DUPLICATE'
          : covered.has(r.id)
            ? 'IN_DIME_DOC'
            : undefined;
      transactions.push({ ...r, documentId: d.id, ...(excludedReason ? { excludedReason } : {}) });
    }
  }
  return { docs: out, cancellations: resolvedCancellations, transactions };
}
