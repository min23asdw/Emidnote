import type { ISODate } from '@/domain/types';
import { computePerf, requestOf, type PerfLedger, type PerfOutput, type PerfRequest } from './perfCompute';
import type { WeeklyRows } from './twelveData';

export interface PerfToWorker {
  id: number;
  req: PerfRequest;
}
export type PerfFromWorker = { id: number; ok: true; out: PerfOutput } | { id: number; ok: false; message: string };

/** The part of a Worker the client uses (a fake in tests). */
export interface PerfWorkerLike {
  onmessage: ((e: MessageEvent<PerfFromWorker>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  postMessage(msg: PerfToWorker): void;
  terminate(): void;
}

interface Waiting {
  req: PerfRequest;
  resolve: (out: PerfOutput | null) => void;
  reject: (e: unknown) => void;
}

/**
 * Runs performance requests in a worker. A newer request makes every older one resolve to `null`, so charts never go
 * back to old data. If the worker is missing, fails to load, crashes or answers with an error, the request is
 * computed on the main thread instead, so the page still works.
 */
export function createPerfClient(spawn: () => PerfWorkerLike | null, fallback: (req: PerfRequest) => PerfOutput) {
  let worker: PerfWorkerLike | null = null;
  let latest = 0;
  const waiting = new Map<number, Waiting>();

  /** Compute here, unless a newer request has replaced this one. */
  const local = (id: number, w: Waiting) => {
    if (id !== latest) return w.resolve(null);
    try {
      w.resolve(fallback(w.req));
    } catch (e) {
      w.reject(e);
    }
  };

  const get = (): PerfWorkerLike | null => {
    if (worker) return worker;
    let made: PerfWorkerLike | null;
    try {
      made = spawn();
    } catch {
      made = null;
    }
    if (!made) return null;
    const own = made;
    own.onmessage = (e) => {
      const w = waiting.get(e.data.id);
      if (!w) return;
      waiting.delete(e.data.id);
      if (e.data.id !== latest) w.resolve(null);
      else if (e.data.ok) w.resolve(e.data.out);
      else local(e.data.id, w);
    };
    // A crash or failed load would leave requests waiting forever: recompute them here, spawn afresh next time.
    own.onerror = (e) => {
      e.preventDefault?.();
      own.terminate();
      if (worker === own) worker = null;
      const lost = [...waiting];
      waiting.clear();
      for (const [id, w] of lost) local(id, w);
    };
    worker = own;
    return own;
  };

  return {
    /** Resolves to `null` when a newer request came in meanwhile. */
    run(req: PerfRequest): Promise<PerfOutput | null> {
      const id = ++latest;
      return new Promise((resolve, reject) => {
        for (const [oldId, old] of waiting) {
          waiting.delete(oldId);
          old.resolve(null);
        }
        const w: Waiting = { req, resolve, reject };
        const target = get();
        if (!target) return queueMicrotask(() => local(id, w));
        waiting.set(id, w);
        try {
          target.postMessage({ id, req });
        } catch {
          waiting.delete(id);
          queueMicrotask(() => local(id, w));
        }
      });
    },
  };
}

const client = createPerfClient(
  () =>
    typeof Worker === 'undefined'
      ? null
      : (new Worker(new URL('../../workers/perf.worker.ts', import.meta.url), {
          type: 'module',
        }) as unknown as PerfWorkerLike),
  computePerf,
);

/** `draw` in the worker; `null` means a newer request replaced this one. */
export function drawAsync(
  ledger: PerfLedger,
  symbols: string[],
  got: ReadonlyMap<string, WeeklyRows>,
  today: ISODate,
): Promise<PerfOutput | null> {
  return client.run(requestOf(ledger, symbols, got, today, true));
}

/** The weekly result alone, for the preview while fetching (`analytics` stays null). */
export function previewAsync(
  ledger: PerfLedger,
  symbols: string[],
  got: ReadonlyMap<string, WeeklyRows>,
  today: ISODate,
): Promise<PerfOutput | null> {
  return client.run(requestOf(ledger, symbols, got, today, false));
}
