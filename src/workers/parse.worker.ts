/// <reference lib="webworker" />
import * as pdfjs from 'pdfjs-dist';
// Registers globalThis.pdfjsWorker so pdf.js runs its "fake worker" inside this worker: no nested worker and no
// workerSrc fetch (which connect-src 'none' would block). Concurrency comes from our own worker pool (spec §4.1).
import 'pdfjs-dist/build/pdf.worker.mjs';
import { extractPages, PasswordSkippedError, type PdfjsLike } from '@/pdf/extract';
import { parseDocument } from '@/parsers';
import { sha256Hex } from '@/lib/hash';
import type { FromWorker, ToWorker } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

const proceedWaiters = new Map<number, (proceed: boolean) => void>();
const passwordWaiters = new Map<number, (password: string | null) => void>();

const post = (msg: FromWorker): void => self.postMessage(msg);

function waitFor<T>(map: Map<number, (v: T) => void>, jobId: number): Promise<T> {
  return new Promise((resolve) => map.set(jobId, resolve));
}

async function parse(jobId: number, bytes: ArrayBuffer, password: string | undefined): Promise<void> {
  try {
    post({ type: 'PROGRESS', jobId, stage: 'hash' });
    const data = new Uint8Array(bytes);
    const sha256 = await sha256Hex(data);
    post({ type: 'HASHED', jobId, sha256 });
    if (!(await waitFor(proceedWaiters, jobId))) {
      post({ type: 'DONE', jobId, sha256, encrypted: false, outcome: { kind: 'duplicate' } });
      return;
    }
    post({ type: 'PROGRESS', jobId, stage: 'open' });
    const { pages, encrypted } = await extractPages(pdfjs as unknown as PdfjsLike, data, {
      password,
      onPassword: (reason) => {
        post({ type: 'NEED_PASSWORD', jobId, reason });
        return waitFor(passwordWaiters, jobId);
      },
    });
    post({ type: 'PROGRESS', jobId, stage: 'parse' });
    post({ type: 'DONE', jobId, sha256, encrypted, outcome: parseDocument(pages) });
  } catch (e) {
    const code = e instanceof PasswordSkippedError ? 'PASSWORD_SKIPPED' : 'CORRUPT';
    post({ type: 'FAIL', jobId, code, error: e instanceof Error ? e.name : 'Error' });
  } finally {
    proceedWaiters.delete(jobId);
    passwordWaiters.delete(jobId);
  }
}

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  if (msg.type === 'PARSE') void parse(msg.jobId, msg.bytes, msg.password);
  else if (msg.type === 'PROCEED') proceedWaiters.get(msg.jobId)?.(msg.proceed);
  else if (msg.type === 'PASSWORD_RESULT') passwordWaiters.get(msg.jobId)?.(msg.password);
};
