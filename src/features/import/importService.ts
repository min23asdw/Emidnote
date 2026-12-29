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
import type { InvoiceCancellation, SourceDocument } from '@/domain/types';
import {
  ImportCoordinator,
  type BatchSummary,
  type FileState,
  type ImportItem,
  type PasswordRequest,
  type WorkerLike,
} from '@/import/coordinator';
import type { EmailFromWorker, EmailStats, WorkerPdf } from '@/workers/emailProtocol';

const PDF_RE = /\.pdf$/i;
const MAIL_RE = /\.(mbox|eml)$/i;
const EML_RE = /\.eml$/i;
/**
 * One .eml is read whole into memory. An Outlook wrapper .eml can hold hundreds of Dime e-mails (~310 KB each), so
 * the cap only catches absurd files; it is not the per-message mbox cap.
 */
export const MAX_EML_BYTES = 1024 ** 3;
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
  /** The mail step ended early: the e-mails read so far were imported, the rest of the file was not read. */
  mailPartial?: boolean;
  counted: number;
  /** Review items that need a decision, across the whole database (spec §10.3.7 banner). */
  toDecide: number;
}

const createParseWorker = (): WorkerLike =>
  new Worker(new URL('../../workers/parse.worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike;

function poolSize(): number {
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 2;
  return Math.max(1, Math.min(4, cores - 1)); // spec §4.1
}

export interface MailWorkerLike {
  onmessage: ((e: MessageEvent<EmailFromWorker>) => void) | null;
  onerror: (() => void) | null;
  postMessage(msg: { type: 'READ'; files: File[] }): void;
  terminate(): void;
}

export interface MailRead {
  pdfs: WorkerPdf[];
  cancellations: InvoiceCancellation[];
  stats: EmailStats;
  /** complete; partial = the worker failed mid-file (what was read is kept); aborted = the user left (nothing is kept). */
  status: 'complete' | 'partial' | 'aborted';
}

const NO_STATS: EmailStats = {
  emails: 0,
  dime: 0,
  pdfs: 0,
  cancellations: 0,
  otherNotices: 0,
  oversized: 0,
  unreadable: 0,
};

const createMailWorker = (): MailWorkerLike =>
  new Worker(new URL('../../workers/email.worker.ts', import.meta.url), {
    type: 'module',
  }) as unknown as MailWorkerLike;

/**
 * Reads the mail files in a worker. Abort terminates the worker at once (a multi-GB mbox is not read to the end).
 * A failure mid-file resolves as 'partial' with the PDFs and notices already received instead of rejecting.
 */
export function readMail(
  files: File[],
  onProgress: ImportCallbacks['onMailProgress'],
  signal?: AbortSignal,
  makeWorker: () => MailWorkerLike = createMailWorker,
): Promise<MailRead> {
  const pdfs: WorkerPdf[] = [];
  const cancellations: InvoiceCancellation[] = [];
  if (signal?.aborted) return Promise.resolve({ pdfs, cancellations, stats: NO_STATS, status: 'aborted' });
  const worker = makeWorker();
  let lastStats: EmailStats = NO_STATS;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (status: MailRead['status'], stats: EmailStats): void => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      worker.terminate();
      resolve(
        status === 'aborted'
          ? { pdfs: [], cancellations: [], stats, status }
          : {
              pdfs,
              cancellations,
              stats: { ...stats, pdfs: pdfs.length, cancellations: cancellations.length },
              status,
            },
      );
    };
    const onAbort = (): void => finish('aborted', lastStats);
    signal?.addEventListener('abort', onAbort, { once: true });
    worker.onerror = () => finish('partial', lastStats);
    worker.onmessage = (e: MessageEvent<EmailFromWorker>) => {
      const m = e.data;
      if (settled) return;
      if (m.type === 'PDF') pdfs.push(m.pdf);
      else if (m.type === 'CANCELLATION') cancellations.push(m.cancellation);
      else if (m.type === 'PROGRESS') {
        const { type: _t, bytesRead: _b, totalBytes: _o, ...stats } = m;
        lastStats = stats;
        onProgress(m);
      } else if (m.type === 'DONE') {
        const { type: _t, ...stats } = m;
        finish('complete', stats);
      } else finish('partial', lastStats);
    };
    worker.postMessage({ type: 'READ', files });
  });
}

/** One import batch: mail → PDFs + cancellation notices, PDFs → worker pool, then the ledger is reconciled. */
export async function runImport(db: EmidDB, files: readonly File[], cb: ImportCallbacks): Promise<ImportReport> {
  const importBatchId = crypto.randomUUID();
  const importedAt = new Date().toISOString();
  const pdfFiles = files.filter((f) => PDF_RE.test(f.name));
  const allMail = files.filter((f) => MAIL_RE.test(f.name));
  const tooBig = allMail.filter((f) => EML_RE.test(f.name) && f.size > MAX_EML_BYTES);
  const mailFiles = allMail.filter((f) => !tooBig.includes(f));
  const rejected = files.length - pdfFiles.length - allMail.length; // oversized .eml are reported as mail.oversized, not as rejected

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
  let mailPartial = false;
  if (tooBig.length > 0) mail = { ...NO_STATS, emails: tooBig.length, oversized: tooBig.length };
  if (mailFiles.length > 0) {
    const fromMail = await readMail(mailFiles, cb.onMailProgress, cb.signal);
    mailPartial = fromMail.status === 'partial';
    const add = (k: keyof EmailStats): number => fromMail.stats[k] + (mail?.[k] ?? 0);
    mail = Object.fromEntries(
      Object.keys(NO_STATS).map((k) => [k, add(k as keyof EmailStats)]),
    ) as unknown as EmailStats;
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
  return { ...result, rejected, ...(mail ? { mail } : {}), ...(mailPartial ? { mailPartial } : {}) };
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
): Promise<Omit<ImportReport, 'rejected' | 'mail' | 'mailPartial'>> {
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
    // The PDF reader would not load (a stale page after a release): let public/recover.js clean up and reload once.
    onEngineFailed: () => window.dispatchEvent(new Event('emidnote:recover')),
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
  const [docs, transactions, cancellations] = await Promise.all([
    db.documents.toArray(),
    db.transactions.toArray(),
    db.cancellations.toArray(),
  ]);
  // One read of the documents serves both numbers (they carry lazy Blob handles; no second pass over the table).
  const needsReview = docs.filter((d) => d.importBatchId === importBatchId && d.parseStatus === 'needs_review').length;
  const toDecide = countBySeverity(buildReviewItems({ docs, transactions, cancellations })).decide;
  return { summary, rows, needsReview, counted, toDecide };
}

/** Stored files that an older parser or classifier read wrongly (statements, unrecognised files, files with errors): they can be read again. */
export async function outdatedStored(db: EmidDB): Promise<SourceDocument[]> {
  const [byType, withErrors] = await Promise.all([
    db.documents.where('docType').anyOf('OFFSHORE_MONTHLY_STATEMENT', 'UNKNOWN').toArray(),
    db.documents.where('status').equals('ERROR').toArray(),
  ]);
  const byId = new Map([...byType, ...withErrors].map((d) => [d.id, d] as const));
  return [...byId.values()].filter((d) => d.bytes && isOutdatedStatement(d));
}

/**
 * How many stored files `outdatedStored` would return, without keeping any of them (a cursor, so no document list is
 * built). The popup and banners ask on every database change, so this must stay cheap.
 */
export async function countOutdated(db: EmidDB): Promise<number> {
  const ids = new Set<string>();
  const pick = (d: SourceDocument): void => {
    if (d.bytes && isOutdatedStatement(d)) ids.add(d.id);
  };
  await Promise.all([
    db.documents.where('docType').anyOf('OFFSHORE_MONTHLY_STATEMENT', 'UNKNOWN').each(pick),
    db.documents.where('status').equals('ERROR').each(pick),
  ]);
  return ids.size;
}

/** Review K: retry stored files that failed (wrong/missing password, unreadable), keeping their e-mail origin. */
export async function retryFailed(
  db: EmidDB,
  docs: readonly SourceDocument[],
  cb: Omit<ImportCallbacks, 'onMailProgress'>,
): Promise<Omit<ImportReport, 'rejected' | 'mail' | 'mailPartial'>> {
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
): Promise<Omit<ImportReport, 'rejected' | 'mail' | 'mailPartial'>> => retryFailed(db, await outdatedStored(db), cb);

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
