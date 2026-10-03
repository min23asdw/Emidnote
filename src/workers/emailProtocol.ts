import type { InvoiceCancellation } from '@/domain/types';

export interface EmailStats {
  emails: number;
  dime: number;
  pdfs: number;
  cancellations: number;
  otherNotices: number;
  oversized: number;
  unreadable: number;
}

export interface WorkerPdf {
  fileName: string;
  bytes: ArrayBuffer;
  emailDate?: string;
  emailMessageId?: string;
  emailSubject?: string;
}

export type EmailToWorker = { type: 'READ'; files: File[] };

export type EmailFromWorker =
  | ({ type: 'PROGRESS'; bytesRead: number; totalBytes: number } & EmailStats)
  | { type: 'PDF'; pdf: WorkerPdf }
  | { type: 'CANCELLATION'; cancellation: InvoiceCancellation }
  | ({ type: 'DONE' } & EmailStats)
  | { type: 'ERROR'; error: string };
