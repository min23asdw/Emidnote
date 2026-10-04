import { describe, expect, it, vi } from 'vitest';
import { ImportCoordinator, type ImportItem, type PasswordRequest, type WorkerLike } from '@/import/coordinator';
import type { FromWorker, ToWorker } from '@/workers/protocol';
import type { DocumentParse } from '@/parsers';

/** A fake parse worker: file bytes are "<id>|<password or ->"; it speaks the real protocol. */
class FakeWorker implements WorkerLike {
  onmessage: ((e: MessageEvent<FromWorker>) => void) | null = null;
  readonly seenPasswords: (string | undefined)[] = [];
  private waiting = new Map<number, (v: unknown) => void>();
  terminated = false;

  postMessage(msg: ToWorker): void {
    if (msg.type === 'PARSE') void this.parse(msg.jobId, new TextDecoder().decode(msg.bytes), msg.password);
    else if (msg.type === 'PROCEED') this.waiting.get(msg.jobId)?.(msg.proceed);
    else this.waiting.get(msg.jobId)?.(msg.password);
  }
  terminate(): void {
    this.terminated = true;
  }
  private emit(m: FromWorker): void {
    queueMicrotask(() => this.onmessage?.({ data: m } as MessageEvent<FromWorker>));
  }
  private wait<T>(jobId: number): Promise<T> {
    return new Promise((r) => this.waiting.set(jobId, r as (v: unknown) => void));
  }
  private async parse(jobId: number, text: string, password: string | undefined): Promise<void> {
    const [id, required] = text.split('|');
    this.emit({ type: 'HASHED', jobId, sha256: id! });
    if (!(await this.wait<boolean>(jobId))) {
      this.emit({ type: 'DONE', jobId, sha256: id!, encrypted: false, outcome: { kind: 'duplicate' } });
      return;
    }
    let tried = password;
    this.seenPasswords.push(tried);
    if (required !== '-') {
      while (tried !== required) {
        this.emit({ type: 'NEED_PASSWORD', jobId, reason: tried === undefined ? 'NEED' : 'INCORRECT' });
        const next = await this.wait<string | null>(jobId);
        if (next === null) {
          this.emit({ type: 'FAIL', jobId, code: 'PASSWORD_SKIPPED', error: 'PasswordSkippedError' });
          return;
        }
        tried = next;
      }
    }
    const outcome: DocumentParse = { kind: 'unknown', pageCount: 1 };
    this.emit({ type: 'DONE', jobId, sha256: id!, encrypted: required !== '-', outcome });
  }
}

const item = (id: string, password = '-'): ImportItem => ({
  key: id,
  fileName: `${id}.pdf`,
  size: 1,
  read: async () => new TextEncoder().encode(`${id}|${password}`).buffer as ArrayBuffer,
});

function setup(answers: (string | null)[], known: string[] = [], poolSize = 2) {
  const asked: PasswordRequest[] = [];
  const workers: FakeWorker[] = [];
  const parsed: string[] = [];
  const coordinator = new ImportCoordinator({
    createWorker: () => {
      const w = new FakeWorker();
      workers.push(w);
      return w;
    },
    poolSize,
    isKnownId: (sha) => known.includes(sha),
    askPassword: vi.fn(async (req: PasswordRequest) => {
      asked.push(req);
      return answers.shift() ?? null;
    }),
    onParsed: async (f) => {
      parsed.push(f.sha256);
      return 'ok';
    },
  });
  return { coordinator, asked, workers, parsed };
}

describe('ImportCoordinator (spec §4.1 batch password strategy)', () => {
  it('asks once and reuses the password for the whole batch', async () => {
    const { coordinator, asked, parsed, workers } = setup(['1234']);
    const summary = await coordinator.run(['a', 'b', 'c', 'd', 'e'].map((id) => item(id, '1234')));
    expect(asked.map((a) => a.reason)).toEqual(['NEED']);
    expect(summary.ok).toBe(5);
    expect(parsed.sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(workers.every((w) => w.terminated)).toBe(true);
  });

  it('retries a wrong first password without limit', async () => {
    const { coordinator, asked } = setup(['0000', '1111', '1234']);
    const summary = await coordinator.run([item('a', '1234'), item('b', '1234')]);
    expect(asked.map((a) => a.reason)).toEqual(['NEED', 'INCORRECT', 'INCORRECT']);
    expect(summary.ok).toBe(2);
  });

  it('collects files that need another password and asks for them together at the end', async () => {
    const { coordinator, asked } = setup(['1234', '9999'], [], 1);
    const summary = await coordinator.run([item('a', '1234'), item('x', '9999'), item('b', '1234'), item('y', '9999')]);
    expect(asked).toEqual([
      { reason: 'NEED', fileNames: ['a.pdf'] },
      { reason: 'OTHER', fileNames: ['x.pdf', 'y.pdf'] },
    ]);
    expect(summary.ok).toBe(4);
  });

  it('keeps asking for the remaining files until they open or are skipped', async () => {
    const { coordinator, asked } = setup(['1234', 'nope', null], [], 1);
    const summary = await coordinator.run([item('a', '1234'), item('x', '9999')]);
    expect(asked.map((a) => a.reason)).toEqual(['NEED', 'OTHER', 'OTHER']);
    expect(summary).toMatchObject({ ok: 1, skipped: 1 });
  });

  it('skips a file when the user skips its prompt', async () => {
    const { coordinator } = setup([null], [], 1);
    const summary = await coordinator.run([item('a', '1234')]);
    expect(summary).toMatchObject({ skipped: 1, ok: 0 });
  });

  it('skips known and repeated files before asking for any password', async () => {
    const { coordinator, asked, parsed } = setup(['1234'], ['known']);
    const summary = await coordinator.run([
      item('known', '1234'),
      item('a', '-'),
      { ...item('a', '-'), key: 'a-again' },
    ]);
    expect(asked).toEqual([]);
    expect(summary).toMatchObject({ duplicate: 2, ok: 1 });
    expect(parsed).toEqual(['a']);
  });

  it('a stale INCORRECT from a slow worker does not discard a newer good password', async () => {
    // Three workers start without a password, all get NEED, share one prompt; the first answer is wrong,
    // the second right. Every file must open with exactly two prompts.
    const { coordinator, asked } = setup(['0000', '1234'], [], 3);
    const summary = await coordinator.run(['a', 'b', 'c', 'd'].map((id) => item(id, '1234')));
    expect(asked.map((a) => a.reason)).toEqual(['NEED', 'INCORRECT']);
    expect(summary.ok).toBe(4);
  });

  it('marks a file failed when its worker crashes instead of hanging', async () => {
    const coordinator = new ImportCoordinator({
      createWorker: () => {
        const w: WorkerLike = {
          onmessage: null,
          onerror: null,
          postMessage: () => queueMicrotask(() => w.onerror?.(new Event('error'))),
          terminate: () => undefined,
        };
        return w;
      },
      poolSize: 1,
      isKnownId: () => false,
      askPassword: async () => null,
      onParsed: async () => 'ok',
    });
    expect(await coordinator.run([item('a')])).toMatchObject({ failed: 1 });
  });

  it('a file from another account opened in parallel is deferred, not treated as a wrong password', async () => {
    // x fails with the batch password while a is still opening with it: x must wait, then go to the end.
    const { coordinator, asked } = setup(['1234', null], [], 2);
    const summary = await coordinator.run([item('x', '9999'), item('a', '1234')]);
    expect(asked.map((r) => r.reason)).toEqual(['NEED', 'OTHER']);
    expect(summary).toMatchObject({ ok: 1, skipped: 1 });
  });

  it('forgets the password when the batch ends', async () => {
    const { coordinator, workers } = setup(['1234', '1234'], [], 1);
    await coordinator.run([item('a', '1234')]);
    await coordinator.run([item('b', '1234')]);
    // the second batch starts without a password, so the worker sees `undefined` first
    expect(workers[1]!.seenPasswords[0]).toBeUndefined();
  });
});

describe('stop (the user left the Import page)', () => {
  it('finishes files in progress, skips the rest, and still ends the batch', async () => {
    const { coordinator, parsed } = setup([], [], 1);
    const states: Record<string, string> = {};
    const c = coordinator as unknown as { setState(k: string, s: string): void };
    const original = c.setState.bind(coordinator);
    c.setState = (k, st) => {
      states[k] = st;
      original(k, st);
    };
    const run = coordinator.run([item('a'), item('b'), item('c'), item('d')]);
    coordinator.stop();
    const summary = await run;
    // one worker: the file it had started is saved, the rest never start
    expect(parsed.length).toBeLessThanOrEqual(1);
    expect(Object.values(states).filter((s) => s === 'skipped').length).toBeGreaterThanOrEqual(3);
    expect(summary).toBeDefined();
  });

  it('skips files deferred for another password instead of asking for them', async () => {
    const asked: PasswordRequest[] = [];
    const coordinator: ImportCoordinator = new ImportCoordinator({
      createWorker: () => new FakeWorker(),
      poolSize: 1,
      isKnownId: () => false,
      askPassword: async (req) => {
        asked.push(req);
        coordinator.stop(); // the user leaves while the first prompt is open
        return 'right';
      },
      onParsed: async () => 'ok',
    });
    await coordinator.run([item('a', 'right'), item('b', 'other')]);
    expect(asked.length).toBe(1);
  });
});
