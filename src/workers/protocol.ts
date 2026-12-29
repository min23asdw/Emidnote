import type { DocumentParse } from '@/parsers';
import type { PasswordReason } from '@/pdf/extract';

/** Messages between the import coordinator (main thread) and a parse worker (spec §13 task 5). */
export type ToWorker =
  | { type: 'PARSE'; jobId: number; bytes: ArrayBuffer; password?: string }
  | { type: 'PROCEED'; jobId: number; proceed: boolean }
  /** Answer to NEED_PASSWORD; null gives up on the file. */
  | { type: 'PASSWORD_RESULT'; jobId: number; password: string | null };

/** ENGINE: the PDF reader itself could not be loaded (e.g. a stale chunk after a release); says nothing about the file. */
export type FailCode = 'PASSWORD_SKIPPED' | 'CORRUPT' | 'ENGINE';

export type FromWorker =
  | { type: 'PROGRESS'; jobId: number; stage: 'hash' | 'open' | 'extract' | 'parse' }
  | { type: 'HASHED'; jobId: number; sha256: string }
  | { type: 'NEED_PASSWORD'; jobId: number; reason: PasswordReason }
  | { type: 'DONE'; jobId: number; sha256: string; encrypted: boolean; outcome: DocumentParse | { kind: 'duplicate' } }
  /** `error` is an error class name only: messages are never forwarded, so nothing sensitive can leak into logs. */
  | { type: 'FAIL'; jobId: number; code: FailCode; error: string };
