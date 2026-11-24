import { describe, expect, it } from 'vitest';
import {
  createPerfClient,
  type PerfFromWorker,
  type PerfToWorker,
  type PerfWorkerLike,
} from '@/features/experimental/perfClient';
import type { PerfOutput, PerfRequest } from '@/features/experimental/perfCompute';

const req = (tag: string): PerfRequest => ({
  trades: [],
  splits: [],
  symbols: [tag],
  series: [],
  today: '2026-11-13',
  analytics: true,
});
const out = (tag: string) => ({ result: null, analytics: null, tag }) as unknown as PerfOutput;
const tagOf = (o: PerfOutput | null) => (o as unknown as { tag: string } | null)?.tag ?? null;

/** A worker that answers only when the test says so. */
class FakeWorker implements PerfWorkerLike {
  onmessage: PerfWorkerLike['onmessage'] = null;
  onerror: PerfWorkerLike['onerror'] = null;
  sent: PerfToWorker[] = [];
  terminated = false;
  postMessage(m: PerfToWorker) {
    this.sent.push(m);
  }
  terminate() {
    this.terminated = true;
  }
  answer(m: PerfFromWorker) {
    this.onmessage?.({ data: m } as MessageEvent<PerfFromWorker>);
  }
}

const local = (r: PerfRequest) => out(`local:${r.symbols[0]}`);

describe('perf client', () => {
  it('drops an older answer when a newer request was made', async () => {
    const w = new FakeWorker();
    const c = createPerfClient(() => w, local);
    const first = c.run(req('a'));
    const second = c.run(req('b'));
    w.answer({ id: 2, ok: true, out: out('b') });
    w.answer({ id: 1, ok: true, out: out('a') });
    expect(tagOf(await first)).toBeNull();
    expect(tagOf(await second)).toBe('b');
  });

  it('computes on the main thread when there is no Worker', async () => {
    const c = createPerfClient(() => null, local);
    expect(tagOf(await c.run(req('a')))).toBe('local:a');
    // Two in a row: only the newest is computed.
    const [x, y] = await Promise.all([c.run(req('a')), c.run(req('b'))]);
    expect([tagOf(x), tagOf(y)]).toEqual([null, 'local:b']);
  });

  it('computes on the main thread when the worker cannot be created', async () => {
    const c = createPerfClient(() => {
      throw new Error('no module workers');
    }, local);
    expect(tagOf(await c.run(req('a')))).toBe('local:a');
  });

  it('recomputes locally when the worker crashes, and starts a new one next time', async () => {
    const workers: FakeWorker[] = [];
    const c = createPerfClient(() => {
      const w = new FakeWorker();
      workers.push(w);
      return w;
    }, local);
    const p = c.run(req('a'));
    workers[0]!.onerror?.({ preventDefault() {} } as ErrorEvent);
    expect(tagOf(await p)).toBe('local:a');
    expect(workers[0]!.terminated).toBe(true);
    void c.run(req('b'));
    expect(workers).toHaveLength(2);
  });

  it('recomputes locally when the worker answers with an error', async () => {
    const w = new FakeWorker();
    const c = createPerfClient(() => w, local);
    const p = c.run(req('a'));
    w.answer({ id: 1, ok: false, message: 'boom' });
    expect(tagOf(await p)).toBe('local:a');
  });

  it('rejects when the main-thread computation itself throws', async () => {
    const c = createPerfClient(
      () => null,
      () => {
        throw new Error('bad ledger');
      },
    );
    await expect(c.run(req('a'))).rejects.toThrow('bad ledger');
  });
});
