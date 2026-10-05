import { plainBlob, storeBlob } from '@/db/blobCrypto';
import type { EmidDB } from '@/db/dexie';
import {
  knownDocumentIds,
  isOutdatedStatement,
  reconcileLedger,
  saveCancellations,
  saveDocument,
  toFailedDocument,
  toSourceDocument,
  type FileMeta,
} from '@/db/repository';
import { sha256Hex } from '@/lib/hash';
import { bumpDataRev } from '@/db/dataRev';
import { yieldToUi } from '@/lib/yieldToUi';
import { buildReviewItems, countBySeverity } from '@/review/items';
import type { SourceDocument } from '@/domain/types';
import {
  ImportCoordinator,
  type BatchSummary,
  type FileState,
  type ImportItem,
  type PasswordRequest,
  type WorkerLike,
} from '@/import/coordinator';
import type { InvoiceCancellation } from '@/domain/types';
import type { EmailFromWorker, EmailStats, WorkerPdf } from '@/workers/emailProtocol';

export const PDF_RE = /\.pdf$/i;
export const MAIL_RE = /\.(mbox|eml)$/i;
/** Files listed per slice of main-thread work when a batch starts. */
const FILE_CHUNK = 100;

export interface QueueEntry {
  key: string;
  fileName: string;
  size: number;
}

export interface ImportCallbacks {
  onQueue(entries: QueueEntry[]): void;
  onState(key: string, state: FileState): void;
  onMailProgress(p: { bytesRead: number; totalBytes: number } & EmailStats): void;
  askPassword(req: PasswordRequest): Promise<string | null>;
  /** Aborted when the user leaves the Import page: no new file starts; saved files stay; the ledger is reconciled. */
  signal?: AbortSignal;
}

export interface ImportReport {
  summary: BatchSummary;
  rows: number;
  needsReview: number;
  rejected: number;
  mail?: EmailStats;
  counted: number;
  /** Review items that need a decision, across the whole database (spec §10.3.7 banner). */
  toDecide: number;
}

const createParseWorker = (): WorkerLike =>
  new Worker(new URL('../../workers/parse.worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike;

export function poolSize(): number {
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 2;
  return Math.max(1, Math.min(4, cores - 1)); // spec §4.1
}

function readMail(
  files: File[],
  onProgress: ImportCallbacks['onMailProgress'],
): Promise<{
  pdfs: WorkerPdf[];
  cancellations: InvoiceCancellation[];
  stats: EmailStats;
}> {
  const worker = new Worker(new URL('../../workers/email.worker.ts', import.meta.url), { type: 'module' });
  const pdfs: WorkerPdf[] = [];
  const cancellations: InvoiceCancellation[] = [];
  return new Promise((resolve, reject) => {
    worker.onerror = () => {
      worker.terminate();
      reject(new Error('mail worker crashed'));
    };
    worker.onmessage = (e: MessageEvent<EmailFromWorker>) => {
      const m = e.data;
      if (m.type === 'PDF') pdfs.push(m.pdf);
      else if (m.type === 'CANCELLATION') cancellations.push(m.cancellation);
      else if (m.type === 'PROGRESS') onProgress(m);
      else if (m.type === 'DONE') {
        worker.terminate();
        const { type: _t, ...stats } = m;
        resolve({ pdfs, cancellations, stats });
      } else {
        worker.terminate();
        reject(new Error(`mail read failed: ${m.error}`));
      }
    };
    worker.postMessage({ type: 'READ', files });
  });
}

/** One import batch: mail → PDFs + cancellation notices, PDFs → worker pool, then the ledger is reconciled. */
export async function runImport(db: EmidDB, files: readonly File[], cb: ImportCallbacks): Promise<ImportReport> {
  const importBatchId = crypto.randomUUID();
  const importedAt = new Date().toISOString();
  const pdfFiles = files.filter((f) => PDF_RE.test(f.name));
  const mailFiles = files.filter((f) => MAIL_RE.test(f.name));
  const rejected = files.length - pdfFiles.length - mailFiles.length;

  const metaByKey = new Map<string, FileMeta>();
  const items: ImportItem[] = [];
  // `file.size` of a picked file is a synchronous look at the disk in Chrome (~0.1 ms each): 1,000 files in one go
  // were the import's only long task (~110 ms, profiled). Chunks with a pause keep the page responsive.
  for (let i = 0; i < pdfFiles.length; i++) {
    if (i > 0 && i % FILE_CHUNK === 0) await yieldToUi();
    const file = pdfFiles[i]!;
    const key = `pdf-${i}`;
    const fileSize = file.size;
    metaByKey.set(key, { fileName: file.name, fileSize, bytes: file, importBatchId, importedAt });
    items.push({ key, fileName: file.name, size: fileSize, read: () => file.arrayBuffer() });
  }

  let mail: EmailStats | undefined;
  if (mailFiles.length > 0) {
    const fromMail = await readMail(mailFiles, cb.onMailProgress);
    mail = fromMail.stats;
    await saveCancellations(db, fromMail.cancellations);
    // Oldest e-mail first: when one PDF arrives twice, the first copy (and its e-mail date) wins dedupe (spec 4.6).
    const byDate = [...fromMail.pdfs].sort((a, b) => (a.emailDate ?? '').localeCompare(b.emailDate ?? ''));
    byDate.forEach((pdf, i) => {
      const key = `mail-${i}`;
      const blob = new Blob([pdf.bytes], { type: 'application/pdf' }); // keep a copy: bytes are transferred to a worker
      metaByKey.set(key, {
        fileName: pdf.fileName,
        fileSize: blob.size,
        bytes: blob,
        importBatchId,
        importedAt,
        ...(pdf.emailDate ? { emailDate: pdf.emailDate } : {}),
        ...(pdf.emailMessageId ? { emailMessageId: pdf.emailMessageId } : {}),
        ...(pdf.emailSubject ? { emailSubject: pdf.emailSubject } : {}),
      });
      items.push({ key, fileName: pdf.fileName, size: blob.size, read: () => blob.arrayBuffer() });
    });
  }
  // M9 (user feedback): statements stored by an older parser are read again in the same batch, with the password the
  // user types for this import anyway, so new parser features never mean "import your old files again".
  const outdated = await outdatedStored(db);
  items.push(...storedItems(outdated, metaByKey, importBatchId, importedAt));
  // Left during the e-mail step: notices are saved, the PDFs are not started (importing again later is safe).
  const result = await processItems(db, cb.signal?.aborted ? [] : items, metaByKey, importBatchId, cb);
  return { ...result, rejected, ...(mail ? { mail } : {}) };
}

/** M8: the PDF is sealed before it is stored while encryption at rest is on (outside any transaction). */
async function storedMeta(meta: FileMeta): Promise<FileMeta> {
  return meta.bytes ? { ...meta, bytes: await storeBlob(meta.bytes) } : meta;
}

/** Run PDFs through the worker pool, persist results and failures, then reconcile (shared by import and retry). */
async function processItems(
  db: EmidDB,
  items: ImportItem[],
  metaByKey: Map<string, FileMeta>,
  importBatchId: string,
  cb: Omit<ImportCallbacks, 'onMailProgress'>,
): Promise<Omit<ImportReport, 'rejected' | 'mail'>> {
  cb.onQueue(items.map(({ key, fileName, size }) => ({ key, fileName, size })));
  const known = await knownDocumentIds(db);
  let rows = 0;
  const coordinator = new ImportCoordinator({
    createWorker: createParseWorker,
    poolSize: poolSize(),
    isKnownId: (sha) => known.has(sha),
    askPassword: cb.askPassword,
    onState: cb.onState,
    onParsed: async ({ item, sha256, encrypted, outcome }) => {
      const doc = toSourceDocument(sha256, encrypted, outcome, await storedMeta(metaByKey.get(item.key)!));
      if ((await saveDocument(db, doc)) === 'duplicate') return 'duplicate';
      rows += doc.parsedRows?.length ?? 0;
      // M6: a statement whose summary was read is used (dividends on the Tax page), so it is a success, not "unsupported".
      if (doc.parseStatus === 'unsupported' && doc.deposit) return doc.status === 'OK' ? 'ok' : 'warn';
      if (doc.parseStatus === 'unsupported') return doc.statement ? 'ok' : 'unsupported';
      return doc.status === 'ERROR' ? 'error' : doc.status === 'WARN' ? 'warn' : 'ok';
    },
    onFailed: async (item, reason) => {
      const meta = metaByKey.get(item.key)!;
      if (!meta.bytes) return;
      const id = await sha256Hex(await (await plainBlob(meta.bytes)).arrayBuffer());
      if (known.has(id)) return;
      // M9: an older statement that could not be re-read (password skipped) keeps what was read before.
      const existing = await db.documents.get(id);
      if (existing && existing.parseStatus !== 'failed') return;
      await saveDocument(db, toFailedDocument(id, reason, await storedMeta(meta)));
    },
  });
  const stop = () => coordinator.stop();
  cb.signal?.addEventListener('abort', stop, { once: true });
  const summary = await coordinator.run(items).finally(() => cb.signal?.removeEventListener('abort', stop));
  const { counted } = await reconcileLedger(db);
  await bumpDataRev(db);
  const needsReview = await db.documents
    .where('importBatchId')
    .equals(importBatchId)
    .filter((d) => d.parseStatus === 'needs_review')
    .count();
  const [docs, transactions, cancellations] = await Promise.all([
    db.documents.toArray(),
    db.transactions.toArray(),
    db.cancellations.toArray(),
  ]);
  const toDecide = countBySeverity(buildReviewItems({ docs, transactions, cancellations })).decide;
  return { summary, rows, needsReview, counted, toDecide };
}

/** Stored statements (and unrecognised files) that an older parser or classifier read: they can be read again. */
export async function outdatedStored(db: EmidDB): Promise<SourceDocument[]> {
  const docs = await db.documents.where('docType').anyOf('OFFSHORE_MONTHLY_STATEMENT', 'UNKNOWN').toArray();
  return docs.filter((d) => d.bytes && isOutdatedStatement(d));
}

/** Review K: retry stored files that failed (wrong/missing password, unreadable), keeping their e-mail origin. */
export async function retryFailed(
  db: EmidDB,
  docs: readonly SourceDocument[],
  cb: Omit<ImportCallbacks, 'onMailProgress'>,
): Promise<Omit<ImportReport, 'rejected' | 'mail'>> {
  const importBatchId = crypto.randomUUID();
  const importedAt = new Date().toISOString();
  const metaByKey = new Map<string, FileMeta>();
  const items = storedItems(docs, metaByKey, importBatchId, importedAt);
  return processItems(db, items, metaByKey, importBatchId, cb);
}

/** M9: read stored statements again with the current parser (the Tax page's button). */
export const rereadOutdated = async (
  db: EmidDB,
  cb: Omit<ImportCallbacks, 'onMailProgress'>,
): Promise<Omit<ImportReport, 'rejected' | 'mail'>> => retryFailed(db, await outdatedStored(db), cb);

/** Queue items for stored documents, keeping their e-mail origin. */
function storedItems(
  docs: readonly SourceDocument[],
  metaByKey: Map<string, FileMeta>,
  importBatchId: string,
  importedAt: string,
): ImportItem[] {
  return docs
    .filter((d) => d.bytes)
    .map((d) => {
      const key = `retry-${d.id}`;
      metaByKey.set(key, {
        fileName: d.fileName,
        fileSize: d.fileSize,
        bytes: d.bytes!,
        importBatchId,
        importedAt,
        ...(d.emailDate ? { emailDate: d.emailDate } : {}),
        ...(d.emailMessageId ? { emailMessageId: d.emailMessageId } : {}),
        ...(d.emailSubject ? { emailSubject: d.emailSubject } : {}),
      });
      return {
        key,
        fileName: d.fileName,
        size: d.fileSize,
        read: async () => (await plainBlob(d.bytes!)).arrayBuffer(),
      };
    });
}
