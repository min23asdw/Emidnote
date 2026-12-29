import { describe, expect, it } from 'vitest';
import {
  ImportCoordinator,
  type FileState,
  type ImportItem,
  type ParsedFile,
  type PasswordRequest,
  type WorkerLike,
} from '@/import/coordinator';
import type { FromWorker, ToWorker } from '@/workers/protocol';

/** Fake worker; file bytes are "<sha>|<required password or ->". Speaks the real protocol. */
class W implements WorkerLike {
  onmessage: ((e: MessageEvent<FromWorker>) => void) | null = null;
  terminated = false;
  readonly firstPasswords: (string | undefined)[] = [];
  private waiting = new Map<number, (v: unknown) => void>();
  postMessage(msg: ToWorker): void {
    if (msg.type === 'PARSE') void this.parse(msg.jobId, new TextDecoder().decode(msg.bytes), msg.password);
    else this.waiting.get(msg.jobId)?.(msg.type === 'PROCEED' ? msg.proceed : msg.password);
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
    this.firstPasswords.push(password);
    this.emit({ type: 'HASHED', jobId, sha256: id! });
    if (!(await this.wait<boolean>(jobId))) {
      this.emit({ type: 'DONE', jobId, sha256: id!, encrypted: false, outcome: { kind: 'duplicate' } });
      return;
    }
    let tried = password;
    if (required !== '-') {
      while (tried !== required) {
        this.emit({ type: 'NEED_PASSWORD', jobId, reason: tried === undefined ? 'NEED' : 'INCORRECT' });
        const next = await this.wait<string | null>(jobId);
        if (next === null) {
          this.emit({ type: 'FAIL', jobId, code: 'PASSWORD_SKIPPED', error: 'x' });
          return;
        }
        tried = next;
      }
    }
    this.emit({
      type: 'DONE',
      jobId,
      sha256: id!,
      encrypted: required !== '-',
      outcome: { kind: 'unknown', pageCount: 1 },
    });
  }
}

const item = (id: string, pw = '-', read?: () => Promise<ArrayBuffer>): ImportItem => ({
  key: id,
  fileName: `${id}.pdf`,
  size: 1,
  read: read ?? (async () => new TextEncoder().encode(`${id}|${pw}`).buffer as ArrayBuffer),
});

interface Opts {
  answers?: (string | null)[];
  poolSize?: number;
  known?: string[];
  onParsed?: (f: ParsedFile) => Promise<FileState>;
  onFailed?: (i: ImportItem, r: 'PASSWORD' | 'CORRUPT') => Promise<void>;
}
function make(o: Opts = {}) {
  const answers = [...(o.answers ?? [])];
  const workers: W[] = [];
  const events: [string, FileState][] = [];
  const asked: PasswordRequest[] = [];
  const parsed: string[] = [];
  const coordinator: ImportCoordinator = new ImportCoordinator({
    createWorker: () => {
      const w = new W();
      workers.push(w);
      return w;
    },
    poolSize: o.poolSize ?? 1,
    isKnownId: (s) => (o.known ?? []).includes(s),
    askPassword: async (r) => {
      asked.push(r);
      return answers.shift() ?? null;
    },
    onParsed:
      o.onParsed ??
      (async (f) => {
        parsed.push(f.sha256);
        return 'ok';
      }),
    onState: (k, s) => events.push([k, s]),
    ...(o.onFailed ? { onFailed: o.onFailed } : {}),
  });
  return { coordinator, workers, events, asked, parsed };
}

describe('ImportCoordinator state transitions and summary', () => {
  it('walks a file through queued, reading, parsing, ok in that order', async () => {
    const { coordinator, events } = make();
    await coordinator.run([item('a')]);
    expect(events).toEqual([
      ['a', 'queued'],
      ['a', 'reading'],
      ['a', 'parsing'],
      ['a', 'ok'],
    ]);
  });

  it('marks every file queued before any starts, and returns zero for untouched states', async () => {
    const { coordinator, events } = make();
    const s = await coordinator.run([item('a'), item('b')]);
    expect(events.slice(0, 2)).toEqual([
      ['a', 'queued'],
      ['b', 'queued'],
    ]);
    expect(s).toEqual({
      queued: 0,
      reading: 0,
      parsing: 0,
      ok: 2,
      warn: 0,
      error: 0,
      duplicate: 0,
      unsupported: 0,
      skipped: 0,
      failed: 0,
    });
  });

  it('records the state returned by onParsed (warn, error, unsupported)', async () => {
    const states: FileState[] = ['warn', 'error', 'unsupported'];
    const { coordinator } = make({ onParsed: async () => states.shift()! });
    const s = await coordinator.run([item('a'), item('b'), item('c')]);
    expect(s).toMatchObject({ warn: 1, error: 1, unsupported: 1, ok: 0 });
  });

  it('an empty batch yields an all-zero summary', async () => {
    const { coordinator } = make();
    const s = await coordinator.run([]);
    expect(Object.values(s).every((n) => n === 0)).toBe(true);
  });

  it('creates min(poolSize, files) workers, at least one, and terminates them all', async () => {
    const a = make({ poolSize: 5 });
    await a.coordinator.run([item('a'), item('b')]);
    expect(a.workers).toHaveLength(2);
    expect(a.workers.every((w) => w.terminated)).toBe(true);
    const b = make({ poolSize: 0 });
    expect((await b.coordinator.run([item('a')])).ok).toBe(1);
    expect(b.workers).toHaveLength(1);
  });
});

describe('ImportCoordinator failure handling', () => {
  it('a worker that fires onerror is replaced, so the next file is not sent to a dead worker', async () => {
    /** Fires onerror on its first job and never answers again, like a worker whose script failed to load. */
    class Dead implements WorkerLike {
      onmessage: ((e: MessageEvent<FromWorker>) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      terminated = false;
      postMessage(): void {
        // Only the first job ever hears back; later ones would hang forever.
        const fire = this.onerror;
        this.onerror = null;
        queueMicrotask(() => fire?.(new Event('error')));
      }
      terminate(): void {
        this.terminated = true;
      }
    }
    const created: WorkerLike[] = [];
    const coordinator = new ImportCoordinator({
      createWorker: () => {
        const w = created.length === 0 ? new Dead() : new W();
        created.push(w);
        return w;
      },
      poolSize: 1,
      isKnownId: () => false,
      askPassword: async () => null,
      onParsed: async () => 'ok',
    });
    const s = await coordinator.run([item('a'), item('b')]);
    expect(s).toMatchObject({ failed: 1, ok: 1 });
    expect(created).toHaveLength(2);
    expect((created[0] as Dead).terminated).toBe(true);
    expect((created[1] as W).terminated).toBe(true);
  });

  it('a password typed after its worker crashed does not leave a peer waiting forever', async () => {
    /** Asks for a password, then crashes while the prompt is still open. */
    class Crashing implements WorkerLike {
      onmessage: ((e: MessageEvent<FromWorker>) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      postMessage(msg: { type: string; jobId: number }): void {
        const reply: FromWorker | null =
          msg.type === 'PARSE'
            ? { type: 'HASHED', jobId: msg.jobId, sha256: 'a' }
            : msg.type === 'PROCEED'
              ? { type: 'NEED_PASSWORD', jobId: msg.jobId, reason: 'NEED' }
              : null;
        if (reply) queueMicrotask(() => this.onmessage?.({ data: reply } as MessageEvent<FromWorker>));
      }
      crash(): void {
        this.onerror?.(new Event('error'));
      }
      terminate(): void {}
    }
    const crashing = new Crashing();
    let made = 0;
    const coordinator = new ImportCoordinator({
      createWorker: () => (made++ === 0 ? crashing : new W()),
      poolSize: 2,
      isKnownId: () => false,
      askPassword: async (r) => {
        if (r.fileNames.includes('a.pdf')) {
          crashing.crash(); // a ends CORRUPT while its prompt is open
          await new Promise((done) => setTimeout(done, 0));
          return 'pw'; // answered late: must not put a back into the active set
        }
        return r.reason === 'NEED' ? 'pw' : null; // b: 'pw' is wrong for it, so it waits on peers trying 'pw'
      },
      onParsed: async () => 'ok',
    });
    const outcome = await Promise.race([
      coordinator.run([item('a'), item('b', 'right')]),
      new Promise<'hung'>((done) => setTimeout(() => done('hung'), 1000)),
    ]);
    expect(outcome).not.toBe('hung');
    expect(outcome).toMatchObject({ failed: 1 });
  });

  it('a file whose read() rejects ends failed and reported CORRUPT; the rest of the batch continues', async () => {
    const failed: [string, string][] = [];
    const { coordinator, parsed } = make({
      onFailed: async (i, r) => void failed.push([i.key, r]),
    });
    const bad = item('bad', '-', async () => {
      throw new Error('io');
    });
    const s = await coordinator.run([bad, item('good')]);
    expect(s).toMatchObject({ failed: 1, ok: 1 });
    expect(failed).toEqual([['bad', 'CORRUPT']]);
    expect(parsed).toEqual(['good']);
  });

  it('a throwing onParsed marks only that file failed and later files are still persisted', async () => {
    const saved: string[] = [];
    const { coordinator } = make({
      onParsed: async (f) => {
        if (f.sha256 === 'b') throw new Error('db');
        saved.push(f.sha256);
        return 'ok';
      },
    });
    const s = await coordinator.run([item('a'), item('b'), item('c')]);
    expect(saved).toEqual(['a', 'c']);
    expect(s).toMatchObject({ ok: 2, failed: 1 });
  });

  it('a skipped password prompt is persisted via onFailed as PASSWORD and the file is skipped', async () => {
    const failed: [string, string][] = [];
    const { coordinator } = make({
      answers: [null],
      onFailed: async (i, r) => void failed.push([i.key, r]),
    });
    const s = await coordinator.run([item('a', 'pw')]);
    expect(s).toMatchObject({ skipped: 1, failed: 0, ok: 0 });
    expect(failed).toEqual([['a', 'PASSWORD']]);
  });

  it('a rejecting onFailed does not break the batch', async () => {
    const { coordinator } = make({
      onFailed: async () => {
        throw new Error('db');
      },
    });
    const bad = item('bad', '-', async () => {
      throw new Error('io');
    });
    const s = await coordinator.run([bad, item('good')]);
    expect(s).toMatchObject({ failed: 1, ok: 1 });
  });

  it('files left waiting at the end and then skipped are all reported PASSWORD', async () => {
    const failed: string[] = [];
    const { coordinator, asked } = make({
      answers: ['1234', null],
      onFailed: async (i, r) => void failed.push(`${i.key}:${r}`),
    });
    const s = await coordinator.run([item('a', '1234'), item('x', '9'), item('y', '9')]);
    expect(asked[1]).toEqual({ reason: 'OTHER', fileNames: ['x.pdf', 'y.pdf'] });
    expect(s).toMatchObject({ ok: 1, skipped: 2 });
    expect(failed.sort()).toEqual(['x:PASSWORD', 'y:PASSWORD']);
  });
});

describe('ImportCoordinator persistence and password reuse', () => {
  it('persists one file at a time', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const { coordinator } = make({
      poolSize: 3,
      onParsed: async () => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        inFlight--;
        return 'ok';
      },
    });
    const s = await coordinator.run(['a', 'b', 'c', 'd', 'e'].map((i) => item(i)));
    expect(s.ok).toBe(5);
    expect(maxInFlight).toBe(1);
  });

  it('hands onParsed the item, hash, and encrypted flag', async () => {
    const got: ParsedFile[] = [];
    const { coordinator } = make({
      answers: ['pw'],
      onParsed: async (f) => (got.push(f), 'ok'),
    });
    await coordinator.run([item('a', 'pw'), item('b')]);
    expect(got.map((g) => [g.item.key, g.sha256, g.encrypted])).toEqual([
      ['a', 'a', true],
      ['b', 'b', false],
    ]);
  });

  it('sends the confirmed batch password with the next file instead of asking again', async () => {
    const { coordinator, workers, asked } = make({ answers: ['pw'] });
    await coordinator.run([item('a', 'pw'), item('b', 'pw')]);
    expect(asked).toHaveLength(1);
    expect(workers[0]!.firstPasswords).toEqual([undefined, 'pw']);
  });

  it('does not send a password with unencrypted files before one is known', async () => {
    const { coordinator, workers } = make();
    await coordinator.run([item('a'), item('b')]);
    expect(workers[0]!.firstPasswords).toEqual([undefined, undefined]);
  });

  it('an unencrypted file does not confirm the batch password, so a wrong one is asked again', async () => {
    const { coordinator, asked } = make({ answers: ['bad', 'pw'] });
    const s = await coordinator.run([item('a', 'pw')]);
    expect(asked.map((r) => r.reason)).toEqual(['NEED', 'INCORRECT']);
    expect(s.ok).toBe(1);
  });
});

describe('ImportCoordinator duplicates', () => {
  it('the first file with a hash wins; the later copy is a duplicate and is never persisted', async () => {
    const { coordinator, parsed, events } = make();
    const copy = { ...item('a'), key: 'copy' };
    const s = await coordinator.run([item('a'), copy]);
    expect(parsed).toEqual(['a']);
    expect(s).toMatchObject({ ok: 1, duplicate: 1 });
    expect(events.filter(([k]) => k === 'copy').pop()).toEqual(['copy', 'duplicate']);
  });

  it('a file already in the database is a duplicate even when it is encrypted and no password is given', async () => {
    const { coordinator, asked } = make({ known: ['k'] });
    const s = await coordinator.run([item('k', 'pw')]);
    expect(asked).toEqual([]);
    expect(s.duplicate).toBe(1);
  });

  it('a file retried with another password is not its own duplicate', async () => {
    const { coordinator, parsed } = make({ answers: ['1234', '9999'] });
    const s = await coordinator.run([item('a', '1234'), item('x', '9999')]);
    expect(parsed.sort()).toEqual(['a', 'x']);
    expect(s).toMatchObject({ ok: 2, duplicate: 0 });
  });
});

describe('ImportCoordinator stop()', () => {
  it('stop during the first save: that file is saved, every other file is skipped', async () => {
    const saved: string[] = [];
    const ctx = make({
      onParsed: async (f) => {
        saved.push(f.sha256);
        ctx.coordinator.stop();
        return 'ok';
      },
    });
    const s = await ctx.coordinator.run([item('a'), item('b'), item('c')]);
    expect(saved).toEqual(['a']);
    expect(s).toMatchObject({ ok: 1, skipped: 2, queued: 0 });
    expect(ctx.workers.every((w) => w.terminated)).toBe(true);
  });

  it('stop before run ends every file skipped without parsing', async () => {
    const { coordinator, parsed } = make();
    coordinator.stop();
    const s = await coordinator.run([item('a'), item('b')]);
    expect(parsed).toEqual([]);
    expect(s).toMatchObject({ skipped: 2, ok: 0 });
  });

  it('a file deferred for another password is skipped, not asked for, after stop', async () => {
    const ctx = make({
      answers: ['1234'],
      onParsed: async () => {
        ctx.coordinator.stop();
        return 'ok';
      },
    });
    const s = await ctx.coordinator.run([item('a', '1234'), item('x', '9')]);
    expect(ctx.asked.map((r) => r.reason)).toEqual(['NEED']);
    expect(s).toMatchObject({ ok: 1, skipped: 1 });
  });
});

describe('ImportCoordinator late stop and stray messages', () => {
  it('stop after a file was deferred for another password skips it (not left queued)', async () => {
    let saved = 0;
    const ctx = make({
      answers: ['1234'],
      onParsed: async () => {
        if (++saved === 2) ctx.coordinator.stop(); // a saved, x deferred meanwhile; stop on the last file
        return 'ok';
      },
    });
    const s = await ctx.coordinator.run([item('a', '1234'), item('x', '9'), item('b', '1234')]);
    expect(ctx.asked.map((r) => r.reason)).toEqual(['NEED']);
    expect(s).toMatchObject({ ok: 2, skipped: 1, queued: 0 });
  });

  it('ignores worker messages that belong to another job', async () => {
    class Noisy extends W {
      override postMessage(msg: ToWorker): void {
        if (msg.type === 'PARSE') {
          queueMicrotask(() =>
            this.onmessage?.({
              data: { type: 'FAIL', jobId: msg.jobId + 100, code: 'CORRUPT', error: 'stray' },
            } as MessageEvent<FromWorker>),
          );
        }
        super.postMessage(msg);
      }
    }
    const c = new ImportCoordinator({
      createWorker: () => new Noisy(),
      poolSize: 1,
      isKnownId: () => false,
      askPassword: async () => null,
      onParsed: async () => 'ok',
    });
    expect(await c.run([item('a')])).toMatchObject({ ok: 1, failed: 0 });
  });
});

describe('claims on a hash and open prompts', () => {
  const twin = (id: string, key: string, pw = '-'): ImportItem => ({ ...item(id, pw), key });

  it('a file that failed to save does not make its identical twin a duplicate', async () => {
    let calls = 0;
    const { coordinator, parsed } = make({
      onParsed: async (f) => {
        if (calls++ === 0) throw new Error('disk full');
        parsed.push(f.sha256);
        return 'ok';
      },
    });
    const s = await coordinator.run([twin('a', 'a1'), twin('a', 'a2')]);
    expect(s).toMatchObject({ failed: 1, ok: 1, duplicate: 0 });
  });

  it('a skipped (password refused) file does not make a later identical file a duplicate', async () => {
    const { coordinator, events } = make({ answers: [null, null] });
    await coordinator.run([twin('a', 'a1', 'pw'), twin('a', 'a2', 'pw')]);
    expect(events.filter(([, s]) => s === 'duplicate')).toEqual([]);
  });

  it('stop() ends a batch whose password prompt is still open', async () => {
    const parsed: string[] = [];
    const coordinator = new ImportCoordinator({
      createWorker: () => new W(),
      poolSize: 1,
      isKnownId: () => false,
      askPassword: () => new Promise<string | null>(() => undefined),
      onParsed: async (f) => {
        parsed.push(f.sha256);
        return 'ok';
      },
    });
    const run = coordinator.run([item('a', 'pw')]);
    await new Promise((r) => setTimeout(r, 20));
    coordinator.stop();
    const s = await Promise.race([run, new Promise<'hung'>((r) => setTimeout(() => r('hung'), 500))]);
    expect(s).not.toBe('hung');
    expect(s).toMatchObject({ skipped: 1 });
  });
});

describe('ImportCoordinator: the PDF reader cannot load (ENGINE)', () => {
  /** A worker whose reader fails to load `fails` times in a row, then works. */
  class EngineW extends W {
    static failsLeft = 0;
    override postMessage(msg: ToWorker): void {
      if (msg.type === 'PARSE' && EngineW.failsLeft > 0) {
        EngineW.failsLeft--;
        const jobId = msg.jobId;
        queueMicrotask(() =>
          this.onmessage?.({ data: { type: 'FAIL', jobId, code: 'ENGINE', error: 'TypeError' } } as MessageEvent<FromWorker>),
        );
        return;
      }
      super.postMessage(msg);
    }
  }
  function run(fails: number) {
    EngineW.failsLeft = fails;
    const workers: EngineW[] = [];
    const failed: string[] = [];
    const parsed: string[] = [];
    let engineFailed = 0;
    const coordinator = new ImportCoordinator({
      createWorker: () => {
        const w = new EngineW();
        workers.push(w);
        return w;
      },
      poolSize: 1,
      isKnownId: () => false,
      askPassword: async () => null,
      onParsed: async (f) => {
        parsed.push(f.sha256);
        return 'ok';
      },
      onFailed: async (i) => {
        failed.push(i.key);
      },
      onEngineFailed: () => {
        engineFailed++;
      },
    });
    return { coordinator, workers, failed, parsed, engineFailed: () => engineFailed };
  }

  it('retries the file once on a fresh worker, and reports nothing when that works', async () => {
    const r = run(1);
    const summary = await r.coordinator.run([item('a')]);
    expect(r.parsed).toEqual(['a']);
    expect(summary.ok).toBe(1);
    expect(r.workers.length).toBe(2);
    expect(r.failed).toEqual([]);
    expect(r.engineFailed()).toBe(0);
  });

  it('never stores the files as unreadable, and asks for a heal once, when the reader stays broken', async () => {
    const r = run(100);
    const summary = await r.coordinator.run([item('a'), item('b'), item('c')]);
    expect(summary.failed).toBe(3);
    expect(r.failed).toEqual([]);
    expect(r.parsed).toEqual([]);
    expect(r.engineFailed()).toBe(1);
  });
});
