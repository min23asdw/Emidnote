import type {
  AuditAction,
  AuditEntry,
  AuditSnapshot,
  InvoiceCancellation,
  Money2,
  SourceDocument,
  Transaction,
  TxType,
} from '@/domain/types';
import type { EmidDB } from '@/db/dexie';
import { issueKey, reconcileLedger, revalidate } from '@/db/repository';
import { buildTransaction, rederive } from '@/parsers/dime/rows';
import { decStr } from '@/parsers/numbers';

/**
 * Review decisions (spec §10.3). Every decision is a field patch on documents/notices, recorded in the audit log
 * with the previous values, then the ledger is re-run. Undo writes the previous values back.
 */

type DocField = 'manualVoid' | 'preferredRevision' | 'duplicateResolution' | 'ignoredAt' | 'parsedRows' | 'validation';
type NoticeField = 'manualDocumentId' | 'rejectedDocumentIds' | 'dismissedAt';
/** undefined/null = remove the field. */
type DocPatch = Partial<Record<DocField, unknown>>;
type NoticePatch = Partial<Record<NoticeField, unknown>>;

export interface Decision {
  action: AuditAction;
  docs?: Record<string, DocPatch>;
  cancellations?: Record<string, NoticePatch>;
  txIds?: string[];
  note?: string;
}

const newId = (): string => crypto.randomUUID();
const now = (): string => new Date().toISOString();

function pick(record: object, keys: readonly string[]): Record<string, unknown> {
  const r = record as Record<string, unknown>;
  return Object.fromEntries(keys.map((k) => [k, k in r && r[k] !== undefined ? structuredClone(r[k]) : null]));
}

function applyPatch<T extends object>(record: T, patch: Record<string, unknown>): T {
  const next = { ...record } as Record<string, unknown>;
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || v === null) delete next[k];
    else next[k] = v;
  }
  return next as T;
}

/** Write patches, return the values they replaced. Editing rows re-runs validation on that document. */
async function writePatches(db: EmidDB, d: Pick<Decision, 'docs' | 'cancellations'>, revalidateRows: boolean) {
  const before: AuditSnapshot = { docs: {}, cancellations: {} };
  const after: AuditSnapshot = { docs: {}, cancellations: {} };
  for (const [id, patch] of Object.entries(d.docs ?? {})) {
    const doc = await db.documents.get(id);
    if (!doc) throw new Error(`document not found: ${id}`);
    const keys = Object.keys(patch);
    const touchesRows = revalidateRows && 'parsedRows' in patch;
    const savedKeys = touchesRows ? [...new Set([...keys, 'validation'])] : keys;
    before.docs![id] = pick(doc, savedKeys);
    let next = applyPatch(doc, patch);
    if (touchesRows) next = { ...next, validation: { issues: revalidate(next) } };
    after.docs![id] = pick(next, savedKeys);
    await db.documents.put(next);
  }
  for (const [id, patch] of Object.entries(d.cancellations ?? {})) {
    const c = await db.cancellations.get(id);
    if (!c) throw new Error(`notice not found: ${id}`);
    const keys = Object.keys(patch);
    before.cancellations![id] = pick(c, keys);
    const next = applyPatch(c, patch);
    after.cancellations![id] = pick(next, keys);
    await db.cancellations.put(next);
  }
  return { before, after };
}

/**
 * The patch, its audit entry and the ledger re-run are ONE Dexie transaction (QA E7): a reconcile error rolls the
 * document patch back instead of leaving it saved with a stale ledger. `reconcileLedger` only touches documents,
 * cancellations and transactions (all Dexie), and its own transaction joins this one.
 */
const ledgerTables = (db: EmidDB) => [db.documents, db.cancellations, db.transactions, db.audit];

export async function applyDecision(db: EmidDB, d: Decision, id = newId()): Promise<AuditEntry> {
  return db.transaction('rw', ledgerTables(db), async () => {
    const { before, after } = await writePatches(db, d, true);
    const e: AuditEntry = {
      id,
      at: now(),
      action: d.action,
      documentIds: Object.keys(d.docs ?? {}),
      ...(d.cancellations ? { cancellationIds: Object.keys(d.cancellations) } : {}),
      ...(d.txIds ? { txIds: d.txIds } : {}),
      before,
      after,
      ...(d.note ? { note: d.note } : {}),
    };
    await db.audit.add(e);
    await reconcileLedger(db);
    return e;
  });
}

/**
 * Row edits are built from the stored document, read again inside the decision's transaction, so a caller's stale
 * snapshot never overwrites newer edits (QA E7). The nested applyDecision joins the same transaction.
 */
function withFreshDoc(db: EmidDB, docId: string, build: (fresh: SourceDocument) => Decision): Promise<AuditEntry> {
  return db.transaction('rw', ledgerTables(db), async () => {
    const fresh = await db.documents.get(docId);
    if (!fresh) throw new Error(`document not found: ${docId}`);
    return applyDecision(db, build(fresh));
  });
}

/** Restore the values an entry replaced (spec §10.3.4: every decision can be undone). */
export async function undo(db: EmidDB, auditId: string): Promise<void> {
  await db.transaction('rw', ledgerTables(db), async () => {
    const e = await db.audit.get(auditId);
    if (!e || e.undoneAt || !e.before) return;
    // Restore verbatim (validation included), so no re-validation here.
    await writePatches(db, { docs: e.before.docs, cancellations: e.before.cancellations }, false);
    const at = now();
    await db.audit.update(auditId, { undoneAt: at });
    await db.audit.add({
      id: newId(),
      at,
      action: 'UNDO',
      undoes: auditId,
      documentIds: e.documentIds,
      ...(e.cancellationIds ? { cancellationIds: e.cancellationIds } : {}),
      before: e.after,
      after: e.before,
    });
    await reconcileLedger(db);
  });
}

// ---- the decisions offered by Review (spec §10.3.5) ----

/** A: keep one invoice, void the other. */
export function voidDocument(db: EmidDB, voidId: string, keptId?: string): Promise<AuditEntry> {
  const id = newId();
  return applyDecision(
    db,
    {
      action: 'VOID_MANUAL',
      docs: {
        [voidId]: { manualVoid: { auditId: id, at: now(), ...(keptId ? { keptDocumentId: keptId } : {}) } },
        ...(keptId ? { [keptId]: { manualVoid: undefined } } : {}),
      },
    },
    id,
  );
}

/** A: "not a duplicate, keep both" — only after the user confirmed the extra rows (UI). */
export function keepBoth(db: EmidDB, docId: string): Promise<AuditEntry> {
  return applyDecision(db, { action: 'KEEP_BOTH', docs: { [docId]: { duplicateResolution: 'KEEP_BOTH' } } });
}

/** E: pick the valid copy among documents sharing a taxInvoiceNo. */
export function chooseRevision(db: EmidDB, chosenId: string, groupIds: readonly string[]): Promise<AuditEntry> {
  const docs = Object.fromEntries(
    groupIds.map((id) => [id, { preferredRevision: id === chosenId ? true : undefined }]),
  );
  return applyDecision(db, { action: 'CHOOSE_REVISION', docs });
}

/** C: "this is the file" for a notice the matcher could not resolve. */
export function matchNotice(db: EmidDB, noticeId: string, docId: string): Promise<AuditEntry> {
  return applyDecision(db, {
    action: 'MATCH_CANCELLATION',
    cancellations: { [noticeId]: { manualDocumentId: docId, dismissedAt: undefined } },
  });
}

/** B: "this match is wrong" — never match this notice to that document again. */
export async function unmatchNotice(db: EmidDB, notice: InvoiceCancellation, docId: string): Promise<AuditEntry> {
  return applyDecision(db, {
    action: 'UNMATCH',
    cancellations: {
      [notice.id]: {
        rejectedDocumentIds: [...new Set([...(notice.rejectedDocumentIds ?? []), docId])],
        manualDocumentId: undefined,
      },
    },
  });
}

/** C: "not relevant, hide". */
export function dismissNotice(db: EmidDB, noticeId: string): Promise<AuditEntry> {
  return applyDecision(db, { action: 'DISMISS_CANCELLATION', cancellations: { [noticeId]: { dismissedAt: now() } } });
}

/** F/G/H: "the document is right" — acknowledge issues by key. */
export async function acknowledge(db: EmidDB, doc: SourceDocument, keys: readonly string[]): Promise<AuditEntry> {
  const at = now();
  const issues = doc.validation.issues.map((i) => (keys.includes(issueKey(i)) ? { ...i, ackAt: at } : i));
  return applyDecision(db, { action: 'ACK', docs: { [doc.id]: { validation: { issues } } } });
}

/** I/J/K: leave a file out of everything. */
export function ignoreFile(db: EmidDB, docId: string): Promise<AuditEntry> {
  return applyDecision(db, { action: 'IGNORE_FILE', docs: { [docId]: { ignoredAt: now() } } });
}

export interface RowEdit {
  type?: TxType;
  symbol?: string;
  settlementDate?: string;
  units?: string;
  unitPrice?: string;
  gross?: Money2;
  feeInclVat?: Money2;
  withholdingTax?: Money2;
  total?: Money2;
}

const normMoney = (m: Money2): Money2 => ({
  ccy: decStr(m.ccy),
  thb: m.thb === null || m.thb === '' ? null : decStr(m.thb),
});

function normalizeEdit(e: RowEdit): RowEdit {
  return {
    ...e,
    ...(e.units !== undefined ? { units: decStr(e.units) } : {}),
    ...(e.unitPrice !== undefined ? { unitPrice: decStr(e.unitPrice) } : {}),
    ...(e.gross ? { gross: normMoney(e.gross) } : {}),
    ...(e.feeInclVat ? { feeInclVat: normMoney(e.feeInclVat) } : {}),
    ...(e.withholdingTax ? { withholdingTax: normMoney(e.withholdingTax) } : {}),
    ...(e.total ? { total: normMoney(e.total) } : {}),
  };
}

/** The row may have been deleted from another tab since the screen loaded; fail loudly instead of a no-op audit entry. */
function assertRowExists(fresh: SourceDocument, rowId: string): void {
  if (!(fresh.parsedRows ?? []).some((r) => r.id === rowId)) throw new Error(`row no longer exists: ${rowId}`);
}

/** F/H: correct values of one row. The original values stay in the audit log. */
export function editRow(db: EmidDB, doc: SourceDocument, rowId: string, edit: RowEdit): Promise<AuditEntry> {
  return withFreshDoc(db, doc.id, (fresh) => {
    assertRowExists(fresh, rowId);
    const rows = (fresh.parsedRows ?? []).map((r) =>
      r.id === rowId ? rederive({ ...r, ...normalizeEdit(edit), manualOverride: true }) : r,
    );
    return { action: 'EDIT', docs: { [fresh.id]: { parsedRows: rows } }, txIds: [rowId] };
  });
}

export interface NewRow {
  orderId: string;
  type: string;
  symbol: string;
  settlementDate: string; // ISO
  units: string;
  unitPrice: string;
  gross: Money2;
  feeInclVat: Money2;
  withholdingTax?: Money2;
  total: Money2;
}

/** G/I: add a row the parser missed. */
export function addRow(db: EmidDB, snapshot: SourceDocument, row: NewRow): Promise<AuditEntry> {
  return withFreshDoc(db, snapshot.id, (doc) => {
    const rows: Transaction[] = doc.parsedRows ?? [];
    const isFund = doc.docType === 'MF_CONFIRMATION_NOTE';
    const market = doc.docType === 'TH_CONFIRMATION_NOTE' || isFund ? 'TH' : 'OFFSHORE';
    const zero: Money2 = { ccy: '0.00', thb: '0.00' };
    const { tx } = buildTransaction({
      taxInvoiceNo: doc.taxInvoiceNo ?? doc.docKey,
      lineIdx: rows.length,
      orderId: row.orderId,
      market,
      ...(isFund ? { instrument: 'FUND' as const } : {}),
      tradeDate: doc.effectiveDate ?? row.settlementDate,
      settlementDate: row.settlementDate,
      typeRaw: row.type,
      symbol: row.symbol,
      units: row.units,
      unitPrice: row.unitPrice,
      currency: market === 'TH' ? 'THB' : 'USD',
      gross: normMoney(row.gross),
      feeInclVat: normMoney(row.feeInclVat),
      withholdingTax: row.withholdingTax ? normMoney(row.withholdingTax) : zero,
      total: normMoney(row.total),
      rowWarnings: ['added by hand in Review'],
      source: { page: 1, y: 0 },
    });
    const added: Transaction = { ...tx, documentId: doc.id, manualOverride: true };
    return {
      action: 'ADD_ROW',
      docs: { [doc.id]: { parsedRows: [...rows, added] } },
      txIds: [added.id],
    };
  });
}

/** Transactions tab (spec §8 "ลบ"): drop one row from its document. The row stays in the audit log for undo. */
export function deleteRow(db: EmidDB, doc: SourceDocument, rowId: string): Promise<AuditEntry> {
  return withFreshDoc(db, doc.id, (fresh) => {
    assertRowExists(fresh, rowId);
    return {
      action: 'DELETE_ROW',
      docs: { [fresh.id]: { parsedRows: (fresh.parsedRows ?? []).filter((r) => r.id !== rowId) } },
      txIds: [rowId],
    };
  });
}
