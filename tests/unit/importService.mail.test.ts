import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDb, type EmidDB } from '@/db/dexie';
import { MAX_EML_BYTES, readMail, runImport, type MailWorkerLike } from '@/features/import/importService';
import type { EmailFromWorker } from '@/workers/emailProtocol';

const zero = { emails: 0, dime: 0, pdfs: 0, cancellations: 0, otherNotices: 0, oversized: 0, unreadable: 0 };

class FakeWorker implements MailWorkerLike {
  onmessage: ((e: MessageEvent<EmailFromWorker>) => void) | null = null;
  onerror: (() => void) | null = null;
  terminated = false;
  postMessage(): void {}
  terminate(): void {
    this.terminated = true;
  }
  send(m: EmailFromWorker): void {
    this.onmessage?.({ data: m } as MessageEvent<EmailFromWorker>);
  }
}
const pdf = (n: string): EmailFromWorker => ({ type: 'PDF', pdf: { fileName: n, bytes: new ArrayBuffer(1) } });

describe('readMail (QA E4)', () => {
  it('abort stops the worker and resolves aborted without waiting for DONE', async () => {
    const w = new FakeWorker();
    const ac = new AbortController();
    const p = readMail(
      [],
      () => {},
      ac.signal,
      () => w,
    );
    w.send(pdf('a.pdf'));
    ac.abort();
    const r = await p;
    expect(w.terminated).toBe(true);
    expect(r.status).toBe('aborted');
  });

  it('an already aborted signal never starts a worker', async () => {
    const ac = new AbortController();
    ac.abort();
    let made = 0;
    const r = await readMail(
      [],
      () => {},
      ac.signal,
      () => (made++, new FakeWorker()),
    );
    expect(made).toBe(0);
    expect(r.status).toBe('aborted');
  });

  it('an error mid-file keeps the PDFs already read and reports partial', async () => {
    const w = new FakeWorker();
    const p = readMail(
      [],
      () => {},
      undefined,
      () => w,
    );
    w.send(pdf('a.pdf'));
    w.send(pdf('b.pdf'));
    w.send({ type: 'ERROR', error: 'Boom' });
    const r = await p;
    expect(r.status).toBe('partial');
    expect(r.pdfs.map((x) => x.fileName)).toEqual(['a.pdf', 'b.pdf']);
    expect(r.stats.pdfs).toBe(2);
    expect(w.terminated).toBe(true);
  });

  it('a worker crash is partial too', async () => {
    const w = new FakeWorker();
    const p = readMail(
      [],
      () => {},
      undefined,
      () => w,
    );
    w.send(pdf('a.pdf'));
    w.onerror?.();
    expect((await p).status).toBe('partial');
  });

  it('DONE is complete', async () => {
    const w = new FakeWorker();
    const p = readMail(
      [],
      () => {},
      undefined,
      () => w,
    );
    w.send({ type: 'DONE', ...zero });
    expect((await p).status).toBe('complete');
  });
});

describe('runImport mail limits (QA E5)', () => {
  let db: EmidDB;
  let n = 0;
  beforeEach(() => {
    db = openDb(`import-mail-${n++}`);
    // The PDF pool is created even for an empty queue; it never receives work here.
    vi.stubGlobal(
      'Worker',
      class {
        onmessage = null;
        onerror = null;
        postMessage(): void {}
        terminate(): void {}
      },
    );
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await db.delete();
  });

  it('an .eml over the size limit is reported as oversized and never read', async () => {
    const big = new File(['x'], 'huge.eml');
    Object.defineProperty(big, 'size', { value: 1.5 * 1024 ** 3 });
    const r = await runImport(db, [big], {
      onQueue: () => {},
      onState: () => {},
      onMailProgress: () => {},
      askPassword: async () => null,
    });
    expect(r.mail).toMatchObject({ emails: 1, oversized: 1 });
    expect(r.rejected).toBe(0);
  });
});

describe('.eml size cap', () => {
  it('only catches absurd files: an Outlook wrapper of a few hundred Dime e-mails (~60-200 MB) is read', () => {
    expect(MAX_EML_BYTES).toBe(1024 ** 3);
    expect(200 * 1024 * 1024).toBeLessThan(MAX_EML_BYTES);
  });
});
