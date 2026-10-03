import type {
  DocStatus,
  InvoiceCancellation,
  ParseStatus,
  SourceDocument,
  Transaction,
  ValidationIssue,
} from '@/domain/types';
import type { DocumentParse } from '@/parsers';
import { isLedgerIssue, reconcile, type DocOutcome, type LedgerDoc } from '@/import/reconcile';
import type { EmidDB } from './dexie';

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

export function statusFrom(issues: readonly ValidationIssue[], outcome?: DocOutcome): DocStatus {
  if (outcome?.role === 'REGENERATED') return 'DUPLICATE';
  if (issues.some((i) => i.level === 'ERROR')) return 'ERROR';
  if (issues.some((i) => i.level === 'WARN')) return 'WARN';
  return 'OK';
}

function parseStatusFrom(status: DocStatus, outcome?: DocOutcome): ParseStatus {
  if (outcome?.role === 'REVISION_PENDING' || outcome?.suspectedDuplicateOf) return 'needs_review';
  // An ERROR matters only while the document's rows count.
  const live = !outcome || (outcome.role === 'PRIMARY' && !outcome.voidedBy);
  return status === 'ERROR' && live ? 'needs_review' : 'parsed';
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
  };
  if (outcome.kind === 'unknown') {
    return {
      ...base,
      docKey: docKeyFromFileName(meta.fileName),
      docType: 'UNKNOWN',
      parserId: 'none',
      parserVersion: 0,
      parseStatus: 'unsupported',
      pageCount: outcome.pageCount,
      validation: { issues: [{ rule: 'P0', level: 'WARN', message: 'not a recognised Dime document' }] },
      status: 'WARN',
    };
  }
  const r = outcome.result;
  const issues = r.issues;
  const status = outcome.kind === 'unsupported' ? 'OK' : statusFrom(issues);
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
    validation: { issues },
    status,
    parsedRows: r.rows.map((row) => ({ ...row, documentId: id })),
  };
}

export async function knownDocumentIds(db: EmidDB): Promise<Set<string>> {
  return new Set((await db.documents.toCollection().primaryKeys()) as string[]);
}

export async function saveDocument(db: EmidDB, doc: SourceDocument): Promise<'saved' | 'duplicate'> {
  return db.transaction('rw', db.documents, async () => {
    if (await db.documents.get(doc.id)) return 'duplicate';
    await db.documents.add(doc);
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
    const docs = await db.documents.where('parseStatus').anyOf('parsed', 'needs_review').toArray();
    const ledgerDocs: LedgerDoc[] = docs.map((d) => ({
      id: d.id,
      taxInvoiceNo: d.taxInvoiceNo,
      emailDate: d.emailDate,
      importedAt: d.importedAt,
      effectiveDate: d.effectiveDate,
      issueDate: d.issueDate,
      parsedRows: d.parsedRows ?? [],
      ...(d.duplicateResolution ? { duplicateResolution: d.duplicateResolution } : {}),
    }));
    const result = reconcile(ledgerDocs, await db.cancellations.toArray());

    const updatedDocs = docs.map((d) => {
      const o = result.docs.get(d.id)!;
      const issues = [...d.validation.issues.filter((i) => !isLedgerIssue(i)), ...o.issues];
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

    // Keep manual edits (M2) when the row is still materialised; only the exclusion flag is recomputed.
    const existing = new Map((await db.transactions.toArray()).map((t) => [t.id, t]));
    const next: Transaction[] = result.transactions.map((t) => {
      const prev = existing.get(t.id);
      // An edit belongs to the document it was made on; a revision that replaces that document drops it.
      if (!prev?.manualOverride || prev.documentId !== t.documentId) return t;
      const { excludedReason: _x, ...kept } = prev;
      return t.excludedReason ? { ...kept, excludedReason: t.excludedReason } : kept;
    });
    const nextIds = new Set(next.map((t) => t.id));
    await db.transactions.bulkDelete([...existing.keys()].filter((id) => !nextIds.has(id)));
    // Delete rows whose dedupeKey moves to another id first, so the unique index never collides mid-write.
    const changed = next.filter((t) => !existing.has(t.id) || !sameTx(existing.get(t.id)!, t));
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
