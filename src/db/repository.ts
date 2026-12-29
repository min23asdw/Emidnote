import type {
  DocStatus,
  InvoiceCancellation,
  ParseStatus,
  SourceDocument,
  Transaction,
  ValidationIssue,
} from '@/domain/types';
import type { DocumentParse } from '@/parsers';
import { validateParse } from '@/parsers/validate';
import { isLedgerIssue, reconcile, type DocOutcome, type LedgerDoc } from '@/import/reconcile';
import type { EmidDB } from './dexie';
import { CLASSIFIER_VERSION, MF_PARSER_VERSION, MONTHLY_PARSER_VERSION } from '@/parsers/versions';

export interface FileMeta {
  fileName: string;
  fileSize: number;
  bytes?: Blob;
  importBatchId: string;
  importedAt: string;
  emailDate?: string;
  emailMessageId?: string;
  emailSubject?: string;
}

const FILE_KEY_RE = /^Dime_\w+?_(DIME(?:OS|TH)\d+|9800_\d{14}|DIME\w+?_\d{5,6})(?:_\d{8}_\d{6})?\.pdf$/i;

/** Before parsing, docKey comes from the file name; after parsing it becomes the taxInvoiceNo (guide B3/B4). */
export function docKeyFromFileName(fileName: string): string {
  return FILE_KEY_RE.exec(fileName)?.[1] ?? fileName;
}

/** Identity of an issue across re-runs, so a user's acknowledgement survives reconcile/revalidation. */
export const issueKey = (i: ValidationIssue): string => `${i.rule}|${i.rowIdx ?? ''}|${i.message}`;

/** Copy ackAt from previous issues onto recomputed ones that are still the same issue. */
export function carryAcks(next: readonly ValidationIssue[], prev: readonly ValidationIssue[]): ValidationIssue[] {
  const acked = new Map(prev.filter((i) => i.ackAt).map((i) => [issueKey(i), i.ackAt!]));
  return next.map((i) => (acked.has(issueKey(i)) ? { ...i, ackAt: acked.get(issueKey(i)) } : i));
}

export function statusFrom(issues: readonly ValidationIssue[], outcome?: DocOutcome): DocStatus {
  if (outcome?.role === 'REGENERATED') return 'DUPLICATE';
  const open = issues.filter((i) => !i.ackAt); // acknowledged issues no longer drive the status
  if (open.some((i) => i.level === 'ERROR')) return 'ERROR';
  if (open.some((i) => i.level === 'WARN')) return 'WARN';
  return 'OK';
}

function parseStatusFrom(status: DocStatus, outcome?: DocOutcome): ParseStatus {
  if (outcome?.role === 'REVISION_PENDING' || outcome?.suspectedDuplicateOf) return 'needs_review';
  // (status already ignores acknowledged issues)
  // An ERROR matters only while the document's rows count.
  const live = !outcome || (outcome.role === 'PRIMARY' && !outcome.voidedBy);
  return status === 'ERROR' && live ? 'needs_review' : 'parsed';
}

/** Rules computed by validateParse() from the document's own rows (spec §4.5). */
const ROW_RULES = new Set(['V1', 'V2', 'V3', 'V3b', 'V4', 'V5', 'V6', 'V8']);

/**
 * Re-run V1–V8 on a document's current rows (after a user edit or added row). Parser findings (P*, H1) and
 * ledger issues are kept; acknowledgements carry over where the issue is unchanged.
 */
export function revalidate(doc: SourceDocument): ValidationIssue[] {
  const fresh = validateParse({
    docType: doc.docType,
    parserId: doc.parserId,
    parserVersion: doc.parserVersion,
    pageCount: doc.pageCount,
    header: {},
    ...(doc.summary ? { summary: doc.summary } : {}),
    ...(doc.fxNote ? { fxNote: doc.fxNote } : {}),
    rows: doc.parsedRows ?? [],
    issues: [],
  });
  const kept = doc.validation.issues.filter((i) => !ROW_RULES.has(i.rule));
  return carryAcks([...kept, ...fresh], doc.validation.issues);
}

const LEDGER_FIELDS = [
  'role',
  'supersededBy',
  'voidedBy',
  'suspectedDuplicateOf',
  'validation',
  'status',
  'parseStatus',
] as const;
function ledgerChanged(a: SourceDocument, b: SourceDocument): boolean {
  return LEDGER_FIELDS.some((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}

/** Build the stored record for one file (spec §3 SourceDocument). Ledger fields are filled by reconcileLedger(). */
export function toSourceDocument(
  id: string,
  encrypted: boolean,
  outcome: DocumentParse,
  meta: FileMeta,
): SourceDocument {
  const base = {
    id,
    fileName: meta.fileName,
    fileSize: meta.fileSize,
    ...(meta.bytes ? { bytes: meta.bytes } : {}),
    importedAt: meta.importedAt,
    importBatchId: meta.importBatchId,
    ...(meta.emailDate ? { emailDate: meta.emailDate } : {}),
    ...(meta.emailMessageId ? { emailMessageId: meta.emailMessageId } : {}),
    ...(meta.emailSubject ? { emailSubject: meta.emailSubject } : {}),
    encrypted,
    classifierVersion: CLASSIFIER_VERSION,
  };
  if (outcome.kind === 'unknown') {
    return {
      ...base,
      docKey: docKeyFromFileName(meta.fileName),
      docType: 'UNKNOWN',
      parserId: 'none',
      parserVersion: CLASSIFIER_VERSION,
      parseStatus: 'unsupported',
      pageCount: outcome.pageCount,
      validation: { issues: [{ rule: 'P0', level: 'WARN', message: 'not a recognised Dime document' }] },
      status: 'WARN',
      ...(outcome.trace ? { trace: outcome.trace } : {}),
    };
  }
  const r = outcome.result;
  const issues = r.issues;
  // M9: a deposit statement's checks (running balance, missing pages) do count.
  const status = outcome.kind === 'unsupported' && r.docType !== 'DEPOSIT_STATEMENT' ? 'OK' : statusFrom(issues);
  return {
    ...base,
    docKey: r.header.taxInvoiceNo ?? docKeyFromFileName(meta.fileName),
    docType: r.docType,
    parserId: r.parserId,
    parserVersion: r.parserVersion,
    parseStatus: outcome.kind === 'unsupported' ? 'unsupported' : parseStatusFrom(status),
    pageCount: r.pageCount,
    ...r.header,
    ...(r.summary ? { summary: r.summary } : {}),
    ...(r.fxNote ? { fxNote: r.fxNote } : {}),
    ...(r.statement ? { statement: r.statement } : {}),
    ...(r.deposit ? { deposit: r.deposit } : {}),
    ...(r.trace ? { trace: r.trace } : {}),
    validation: { issues },
    status,
    parsedRows: r.rows.map((row) => ({ ...row, documentId: id })),
  };
}

/** A file we could not open or read (spec §10.3 K). Bytes are kept so Review can retry without re-picking it. */
export function toFailedDocument(id: string, reason: 'PASSWORD' | 'CORRUPT', meta: FileMeta): SourceDocument {
  return {
    id,
    fileName: meta.fileName,
    fileSize: meta.fileSize,
    ...(meta.bytes ? { bytes: meta.bytes } : {}),
    docKey: docKeyFromFileName(meta.fileName),
    importedAt: meta.importedAt,
    importBatchId: meta.importBatchId,
    ...(meta.emailDate ? { emailDate: meta.emailDate } : {}),
    ...(meta.emailMessageId ? { emailMessageId: meta.emailMessageId } : {}),
    ...(meta.emailSubject ? { emailSubject: meta.emailSubject } : {}),
    docType: 'UNKNOWN',
    parserId: 'none',
    parserVersion: 0,
    parseStatus: 'failed',
    failReason: reason,
    encrypted: reason === 'PASSWORD',
    pageCount: 0,
    validation: { issues: [] },
    status: 'ERROR',
  };
}

/**
 * A stored file an older version read wrongly or not at all. Importing the same file again re-reads it instead of
 * skipping it as a duplicate. Covers a monthly statement read by an older parser (M6: v1 reads the dividends to date),
 * a file the classifier did not recognise, and any file with errors that an older classifier produced (e.g. a mutual-fund
 * note read as a Thai stock note). Files the user ignored are left alone.
 */
export const isOutdatedStatement = (d: SourceDocument): boolean =>
  (d.docType === 'OFFSHORE_MONTHLY_STATEMENT' && d.parserVersion < MONTHLY_PARSER_VERSION) ||
  (d.docType === 'MF_CONFIRMATION_NOTE' && d.parserVersion < MF_PARSER_VERSION) ||
  // Unrecognised by an older classifier (e.g. December statements before M6).
  (d.docType === 'UNKNOWN' && d.parseStatus === 'unsupported' && d.parserVersion < CLASSIFIER_VERSION) ||
  (d.status === 'ERROR' &&
    d.parseStatus !== 'failed' &&
    !d.ignoredAt &&
    (d.classifierVersion ?? 0) < CLASSIFIER_VERSION);

/**
 * Files already stored; failed ones and outdated statements are not "known", so importing them again re-reads them.
 * Walks the records with a cursor and keeps only the fields the check needs: the stored PDF bytes are not collected.
 */
export async function knownDocumentIds(db: EmidDB): Promise<Set<string>> {
  const ids = new Set<string>();
  await db.documents.each((d) => {
    if (d.parseStatus !== 'failed' && !isOutdatedStatement(d)) ids.add(d.id);
  });
  return ids;
}

/**
 * Review-owned fields (spec §10.3) that a re-read of the same file must not drop: the user's decisions on the file,
 * and the rows they edited or added. Rows are matched by id: an edited row replaces its re-parsed twin, an added row
 * is kept as is. Edits whose id no longer appears after the re-parse are kept too (they are the user's data, and an
 * id the parser no longer produces cannot collide with a re-parsed row). A row the user deleted comes back, since no
 * tombstone is stored.
 */
function carryReviewState(existing: SourceDocument, doc: SourceDocument): Partial<SourceDocument> {
  const edits = (existing.parsedRows ?? []).filter((r) => r.manualOverride);
  const editIds = new Set(edits.map((r) => r.id));
  const parsedRows =
    edits.length > 0 ? [...(doc.parsedRows ?? []).filter((r) => !editIds.has(r.id)), ...edits] : undefined;
  return {
    ...(existing.ignoredAt ? { ignoredAt: existing.ignoredAt } : {}),
    ...(existing.preferredRevision ? { preferredRevision: existing.preferredRevision } : {}),
    ...(existing.duplicateResolution ? { duplicateResolution: existing.duplicateResolution } : {}),
    ...(existing.manualVoid ? { manualVoid: existing.manualVoid } : {}),
    ...(parsedRows ? { parsedRows } : {}),
    validation: { issues: carryAcks(doc.validation.issues, existing.validation.issues) },
  };
}

export async function saveDocument(db: EmidDB, doc: SourceDocument): Promise<'saved' | 'duplicate'> {
  return db.transaction('rw', db.documents, async () => {
    const existing = await db.documents.get(doc.id);
    if (existing && existing.parseStatus !== 'failed' && !isOutdatedStatement(existing)) return 'duplicate';
    if (existing && doc.parseStatus === 'failed') return 'saved'; // still failing: keep the first record
    // A successful retry replaces the failed record but keeps where the file came from and what the user decided.
    const merged: SourceDocument = existing
      ? {
          ...doc,
          ...(existing.emailDate && !doc.emailDate ? { emailDate: existing.emailDate } : {}),
          ...(existing.emailSubject && !doc.emailSubject ? { emailSubject: existing.emailSubject } : {}),
          ...(existing.emailMessageId && !doc.emailMessageId ? { emailMessageId: existing.emailMessageId } : {}),
          ...carryReviewState(existing, doc),
        }
      : doc;
    await db.documents.put(merged);
    return 'saved';
  });
}

/** Store cancellation notices; an already-known notice keeps its id (sha of Message-ID) and is not duplicated. */
export async function saveCancellations(db: EmidDB, cancellations: readonly InvoiceCancellation[]): Promise<number> {
  return db.transaction('rw', db.cancellations, async () => {
    const existing = new Set((await db.cancellations.toCollection().primaryKeys()) as string[]);
    // The same notice can appear twice in one batch (two mbox files, two labels): keep the first.
    const unique = [...new Map(cancellations.map((c) => [c.id, c] as const)).values()];
    const fresh = unique.filter((c) => !existing.has(c.id));
    await db.cancellations.bulkAdd(fresh);
    return fresh.length;
  });
}

function sameTx(a: Transaction, b: Transaction): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Re-run the ledger (spec §4.6, V7/V9/V10) over everything stored, then write back document roles/status, the
 * cancellation matches and the materialised transaction table. Idempotent; safe to call after every batch.
 */
export async function reconcileLedger(db: EmidDB): Promise<{ counted: number; excluded: number }> {
  return db.transaction('rw', db.documents, db.cancellations, db.transactions, async () => {
    const docs = (await db.documents.where('parseStatus').anyOf('parsed', 'needs_review').toArray()).filter(
      (d) => !d.ignoredAt,
    );
    const ledgerDocs: LedgerDoc[] = docs.map((d) => ({
      id: d.id,
      taxInvoiceNo: d.taxInvoiceNo,
      emailDate: d.emailDate,
      importedAt: d.importedAt,
      effectiveDate: d.effectiveDate,
      issueDate: d.issueDate,
      parsedRows: d.parsedRows ?? [],
      ...(d.duplicateResolution ? { duplicateResolution: d.duplicateResolution } : {}),
      ...(d.manualVoid ? { manualVoid: d.manualVoid.auditId } : {}),
      ...(d.preferredRevision ? { preferredRevision: true } : {}),
    }));
    const result = reconcile(ledgerDocs, await db.cancellations.toArray());

    const updatedDocs = docs.map((d) => {
      const o = result.docs.get(d.id)!;
      const issues = carryAcks(
        [...d.validation.issues.filter((i) => !isLedgerIssue(i)), ...o.issues],
        d.validation.issues,
      );
      const status = statusFrom(issues, o);
      const { supersededBy: _s, voidedBy: _v, suspectedDuplicateOf: _d, ...rest } = d;
      return {
        ...rest,
        role: o.role,
        ...(o.supersededBy ? { supersededBy: o.supersededBy } : {}),
        ...(o.voidedBy ? { voidedBy: o.voidedBy } : {}),
        ...(o.suspectedDuplicateOf ? { suspectedDuplicateOf: o.suspectedDuplicateOf } : {}),
        validation: { issues },
        status,
        parseStatus: parseStatusFrom(status, o),
      };
    });
    // Write back only documents whose ledger fields moved (records carry the PDF Blob; don't rewrite them all).
    await db.documents.bulkPut(updatedDocs.filter((d, i) => ledgerChanged(d, docs[i]!)));
    await db.cancellations.bulkPut(result.cancellations);

    // User edits live in SourceDocument.parsedRows (M2), so the materialised rows are simply the ledger's output.
    const existing = new Map((await db.transactions.toArray()).map((t) => [t.id, t]));
    const next: Transaction[] = result.transactions;
    const nextIds = new Set(next.map((t) => t.id));
    // Delete first, so a dedupeKey that moves to another id never collides on the unique index mid-write.
    // Ids whose dedupeKey changed are deleted too: two ids may swap keys (P3 suffixes follow row order).
    const changed = next.filter((t) => !existing.has(t.id) || !sameTx(existing.get(t.id)!, t));
    await db.transactions.bulkDelete(
      [...existing.keys()].filter((id) => !nextIds.has(id) || changed.some((t) => t.id === id)),
    );
    await db.transactions.bulkPut(changed);
    return {
      counted: next.filter((t) => !t.excludedReason).length,
      excluded: next.filter((t) => t.excludedReason).length,
    };
  });
}

export async function wipeAll(db: EmidDB): Promise<void> {
  await db.delete();
}
