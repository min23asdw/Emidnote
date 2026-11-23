/// <reference lib="webworker" />
import { MboxSplitter } from '@/email/mbox';
import { readDimeEmail, readEmlFile, type DimeEmailResult } from '@/email/dimeEmail';
import type { EmailFromWorker, EmailToWorker } from './emailProtocol';

declare const self: DedicatedWorkerGlobalScope;

const post = (msg: EmailFromWorker, transfer: Transferable[] = []): void => self.postMessage(msg, transfer);

// Oversized mails of the mbox being read are folded into `stats` at the end of the file; progress adds them live so
// a crash mid-file still reports them.
let liveOversized = () => 0;

const stats = { emails: 0, dime: 0, pdfs: 0, cancellations: 0, otherNotices: 0, oversized: 0, unreadable: 0 };

function emit(r: DimeEmailResult): void {
  if (r.kind === 'not_dime') return; // dropped unread: nothing is kept or logged (guide B3)
  if (r.kind === 'unreadable') {
    stats.unreadable++; // a malformed inner mail of an Outlook wrapper: not a Dime mail, not a notice
    return;
  }
  stats.dime++;
  if (r.kind === 'pdfs') {
    for (const pdf of r.pdfs) {
      stats.pdfs++;
      const bytes = pdf.bytes.slice().buffer;
      post({ type: 'PDF', pdf: { ...pdf, bytes } }, [bytes]);
    }
  } else if (r.kind === 'cancellation') {
    stats.cancellations++;
    post({ type: 'CANCELLATION', cancellation: r.cancellation });
  } else {
    stats.otherNotices++;
  }
}

/** One broken message must not stop the rest of the mailbox. */
async function readOne(raw: Uint8Array): Promise<void> {
  try {
    emit(await readDimeEmail(raw));
  } catch {
    stats.unreadable++;
  }
}

async function readFile(file: File, onBytes: (n: number) => void): Promise<void> {
  if (/\.eml$/i.test(file.name)) {
    // One .eml may wrap many e-mails (Outlook guide), so each one found is counted.
    try {
      const results = await readEmlFile(new Uint8Array(await file.arrayBuffer()));
      stats.emails += results.length;
      results.forEach(emit);
    } catch {
      stats.emails++;
      stats.unreadable++;
    }
    onBytes(file.size);
    return;
  }
  // Messages are handled one at a time, so memory stays at about one e-mail (guide B7).
  let queue = Promise.resolve();
  const splitter = new MboxSplitter((raw) => {
    stats.emails++;
    queue = queue.then(() => readOne(raw));
  });
  liveOversized = () => splitter.stats.oversized;
  const reader = file.stream().getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    splitter.push(value);
    onBytes(value.length);
    await queue;
  }
  splitter.end();
  await queue;
  stats.oversized += splitter.stats.oversized;
  liveOversized = () => 0;
}

self.onmessage = async (e: MessageEvent<EmailToWorker>) => {
  if (e.data.type !== 'READ') return;
  const total = e.data.files.reduce((n, f) => n + f.size, 0);
  let read = 0;
  let lastPost = 0;
  try {
    for (const file of e.data.files) {
      await readFile(file, (n) => {
        read += n;
        const now = Date.now();
        if (now - lastPost > 100) {
          lastPost = now; // at most ~10 progress messages per second (guide B7)
          post({ type: 'PROGRESS', bytesRead: read, totalBytes: total, ...stats, oversized: stats.oversized + liveOversized() });
        }
      });
    }
    post({ type: 'DONE', ...stats });
  } catch (err) {
    post({ type: 'ERROR', error: err instanceof Error ? err.name : 'Error' });
  }
};
