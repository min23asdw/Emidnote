import type { EmidDB } from '@/db/dexie';
import {
  knownDocumentIds,
  reconcileLedger,
  saveCancellations,
  saveDocument,
  toSourceDocument,
  type FileMeta,
} from '@/db/repository';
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
}

export interface ImportReport {
  summary: BatchSummary;
  rows: number;
  needsReview: number;
  rejected: number;
  mail?: EmailStats;
  counted: number;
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
  const items: ImportItem[] = pdfFiles.map((file, i) => {
    const key = `pdf-${i}`;
    metaByKey.set(key, { fileName: file.name, fileSize: file.size, bytes: file, importBatchId, importedAt });
    return { key, fileName: file.name, size: file.size, read: () => file.arrayBuffer() };
  });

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
      const doc = toSourceDocument(sha256, encrypted, outcome, metaByKey.get(item.key)!);
      if ((await saveDocument(db, doc)) === 'duplicate') return 'duplicate';
      rows += doc.parsedRows?.length ?? 0;
      if (doc.parseStatus === 'unsupported') return 'unsupported';
      return doc.status === 'ERROR' ? 'error' : doc.status === 'WARN' ? 'warn' : 'ok';
    },
  });
  const summary = await coordinator.run(items);
  const { counted } = await reconcileLedger(db);
  const needsReview = await db.documents
    .where('importBatchId')
    .equals(importBatchId)
    .filter((d) => d.parseStatus === 'needs_review')
    .count();
  return { summary, rows, needsReview, rejected, counted, ...(mail ? { mail } : {}) };
}
