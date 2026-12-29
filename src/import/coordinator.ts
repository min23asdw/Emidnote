import type { DocumentParse } from '@/parsers';
import type { PasswordReason } from '@/pdf/extract';
import type { FailCode, FromWorker, ToWorker } from '@/workers/protocol';

export interface ImportItem {
  key: string;
  fileName: string;
  size: number;
  read(): Promise<ArrayBuffer>;
}

export interface WorkerLike {
  postMessage(msg: ToWorker, transfer?: Transferable[]): void;
  onmessage: ((e: MessageEvent<FromWorker>) => void) | null;
  /** A crashed worker (failed module load, OOM, uncaught error) must not hang the batch. */
  onerror?: ((e: unknown) => void) | null;
  terminate(): void;
}

export type FileState =
  'queued' | 'reading' | 'parsing' | 'ok' | 'warn' | 'error' | 'duplicate' | 'unsupported' | 'skipped' | 'failed';

/** 'OTHER' = end-of-batch question for the files the batch password did not open (spec §4.1). */
export interface PasswordRequest {
  reason: PasswordReason | 'OTHER';
  fileNames: string[];
}

export interface ParsedFile {
  item: ImportItem;
  sha256: string;
  encrypted: boolean;
  outcome: DocumentParse;
}

export interface CoordinatorOptions {
  createWorker(): WorkerLike;
  poolSize: number;
  /** File-level dedupe against the database (spec §4.6). Checked before any password is needed. */
  isKnownId(sha256: string): boolean;
  askPassword(req: PasswordRequest): Promise<string | null>;
  /** Persist one parsed file; called one at a time, in completion order. Returns the file's final state. */
  onParsed(file: ParsedFile): Promise<FileState>;
  onState?(key: string, state: FileState): void;
  /** M2 (spec §10.3 K): a file ended skipped (no password) or unreadable; persist it so Review can retry it. */
  onFailed?(item: ImportItem, reason: 'PASSWORD' | 'CORRUPT'): Promise<void>;
  /**
   * The PDF reader could not be loaded, even on a fresh worker. The files are not stored as unreadable (nothing is
   * known about them); the caller should heal the page (drop stale caches and reload).
   */
  onEngineFailed?(): void;
}

export type BatchSummary = Record<FileState, number>;

type JobResult =
  | {
      kind: 'done';
      sha256: string;
      encrypted: boolean;
      usedPassword: boolean;
      outcome: DocumentParse | { kind: 'duplicate' };
    }
  | { kind: 'fail'; code: FailCode };

type Mode = 'batch' | 'retry';

/**
 * Runs a batch of PDFs through a worker pool. Implements the batch password strategy of spec §4.1: ask once, reuse
 * for every file, collect files that need a different password and ask for them together at the end. The password
 * lives only in this object's memory for the duration of run().
 */
export class ImportCoordinator {
  private batchPassword: string | null = null;
  private confirmed = false;
  private prompt: Promise<{ password: string | null; key: string }> | null = null;
  private retryPassword: string | null = null;
  private readonly deferred: ImportItem[] = [];
  /** Files still to start; a file whose reader failed to load is put back here once, for a fresh worker. */
  private queue: ImportItem[] = [];
  private readonly engineRetried = new Set<string>();
  private engineReported = false;
  /** sha256 → the file that claimed it first in this batch (a retried file must not look like its own duplicate). */
  private readonly seen = new Map<string, string>();
  private readonly states = new Map<string, FileState>();
  private persistChain: Promise<unknown> = Promise.resolve();
  private nextJobId = 1;
  /** jobId → password the job is trying (null = none), for jobs in flight. */
  private readonly active = new Map<number, string | null>();
  /** Jobs parked on INCORRECT while peers with the same password finish. */
  private readonly parked = new Set<number>();
  /** Workers that fired `onerror`: they may be dead, so they are replaced before the next file. */
  private readonly broken = new WeakSet<WorkerLike>();
  private wakers: (() => void)[] = [];
  /** Set by stop(): no new file is started, and files not started yet end as 'skipped'. */
  private stopped = false;
  /** Settles when stop() is called, so a prompt nobody answers cannot keep the batch alive. */
  private readonly stopSignal: Promise<null>;
  private signalStop: () => void = () => undefined;

  /**
   * Stop the batch (the user left the Import page): files in progress finish and are saved, the rest are skipped.
   * Importing them again later is safe, because files already stored are recognised by their hash.
   */
  stop(): void {
    this.stopped = true;
    this.signalStop();
    this.wake();
  }

  private wake(): void {
    const w = this.wakers;
    this.wakers = [];
    w.forEach((f) => f());
  }

  /**
   * A wrong password on one file is ambiguous while other files are still trying the same password: if any of
   * them opens, this file simply belongs to another account (ask at the end) rather than the password being wrong.
   */
  private async waitForPeers(jobId: number, tried: string | null): Promise<void> {
    this.parked.add(jobId);
    this.wake();
    try {
      while (
        !this.confirmed &&
        [...this.active].some(([id, pw]) => id !== jobId && pw === tried && !this.parked.has(id))
      ) {
        await new Promise<void>((r) => this.wakers.push(r));
      }
    } finally {
      this.parked.delete(jobId);
    }
  }

  constructor(private readonly opts: CoordinatorOptions) {
    this.stopSignal = new Promise<null>((resolve) => {
      this.signalStop = () => resolve(null);
    });
  }

  async run(items: readonly ImportItem[]): Promise<BatchSummary> {
    items.forEach((i) => this.setState(i.key, 'queued'));
    const workers = Array.from({ length: Math.max(1, Math.min(this.opts.poolSize, items.length)) }, () =>
      this.opts.createWorker(),
    );
    try {
      this.queue = [...items];
      await Promise.all(
        workers.map(async (_, slot) => {
          // Check for stop() before taking a file, so a stopped batch never drops one unmarked.
          while (!this.stopped) {
            const item = this.queue.shift();
            if (!item) break;
            await this.process(workers[slot]!, item, 'batch');
            workers[slot] = this.healthy(workers[slot]!);
          }
        }),
      );
      if (this.stopped) {
        for (const item of [...this.queue.splice(0), ...this.deferred.splice(0)]) this.setState(item.key, 'skipped');
      } else {
        await this.retryDeferred(workers);
      }
      await this.persistChain;
    } finally {
      workers.forEach((w) => w.terminate());
      this.batchPassword = null; // spec §4.1: clear when the batch ends
      this.retryPassword = null;
    }
    return this.summary();
  }

  private summary(): BatchSummary {
    const out = Object.fromEntries(
      ['queued', 'reading', 'parsing', 'ok', 'warn', 'error', 'duplicate', 'unsupported', 'skipped', 'failed'].map(
        (s) => [s, 0],
      ),
    ) as BatchSummary;
    for (const s of this.states.values()) out[s]++;
    return out;
  }

  private setState(key: string, state: FileState): void {
    this.states.set(key, state);
    this.opts.onState?.(key, state);
  }

  /** A file that ended without being stored gives its hash back, so an identical file later in the batch still runs. */
  private release(key: string): void {
    for (const [sha, owner] of this.seen) if (owner === key) this.seen.delete(sha);
  }

  private fail(item: ImportItem, reason: 'PASSWORD' | 'CORRUPT'): void {
    this.release(item.key);
    this.setState(item.key, reason === 'PASSWORD' ? 'skipped' : 'failed');
    const onFailed = this.opts.onFailed;
    if (onFailed) this.persistChain = this.persistChain.then(() => onFailed(item, reason)).catch(() => undefined);
  }

  /**
   * The reader never loaded, so this says nothing about the file. First time: swap the worker (a fresh one imports the
   * reader again) and queue the file once more. Second time: end it as failed without storing it as unreadable, and
   * tell the caller once so it can heal the page.
   */
  private handleEngineFailure(worker: WorkerLike, item: ImportItem): void {
    this.broken.add(worker);
    this.release(item.key);
    if (!this.engineRetried.has(item.key) && !this.stopped) {
      this.engineRetried.add(item.key);
      this.setState(item.key, 'queued');
      this.queue.push(item);
      return;
    }
    this.setState(item.key, 'failed');
    if (!this.engineReported) {
      this.engineReported = true;
      this.opts.onEngineFailed?.();
    }
  }

  /** Returns true when the file still waits for a (different) password. */
  private async process(worker: WorkerLike, item: ImportItem, mode: Mode): Promise<boolean> {
    this.setState(item.key, 'reading');
    let bytes: ArrayBuffer;
    try {
      bytes = await item.read();
    } catch {
      this.fail(item, 'CORRUPT');
      return false;
    }
    this.setState(item.key, 'parsing');
    const result = await this.runJob(worker, item, bytes, mode);
    if (result.kind === 'fail' && result.code === 'ENGINE') {
      this.handleEngineFailure(worker, item);
      return false;
    }
    if (result.kind === 'fail') {
      const waiting = result.code === 'PASSWORD_SKIPPED' && (mode === 'retry' || this.deferred.includes(item));
      if (waiting) this.setState(item.key, 'queued');
      else this.fail(item, result.code === 'PASSWORD_SKIPPED' ? 'PASSWORD' : 'CORRUPT');
      return waiting;
    }
    if (result.outcome.kind === 'duplicate') {
      this.setState(item.key, 'duplicate');
      return false;
    }
    const parsed: ParsedFile = { item, sha256: result.sha256, encrypted: result.encrypted, outcome: result.outcome };
    const persisted = this.persistChain.then(() => this.opts.onParsed(parsed));
    this.persistChain = persisted.catch(() => undefined);
    try {
      const state = await persisted;
      if (state === 'failed' || state === 'skipped') this.release(item.key);
      this.setState(item.key, state);
    } catch {
      this.release(item.key);
      this.setState(item.key, 'failed');
    }
    return false;
  }

  private runJob(worker: WorkerLike, item: ImportItem, bytes: ArrayBuffer, mode: Mode): Promise<JobResult> {
    const jobId = this.nextJobId++;
    let tried: string | null = mode === 'retry' ? this.retryPassword : this.batchPassword;
    this.active.set(jobId, tried);
    return new Promise<JobResult>((done) => {
      const resolve = (r: JobResult) => {
        this.active.delete(jobId);
        // Only a file that actually needed our password proves it right (owner-only encryption opens without one).
        if (r.kind === 'done' && r.encrypted && r.usedPassword) this.confirmed = true;
        this.wake();
        done(r);
      };
      worker.onerror = () => {
        this.broken.add(worker);
        resolve({ kind: 'fail', code: 'CORRUPT' });
      };
      worker.onmessage = (e: MessageEvent<FromWorker>) => {
        const msg = e.data;
        if (msg.jobId !== jobId) return;
        if (msg.type === 'HASHED') {
          const owner = this.seen.get(msg.sha256);
          const duplicate = this.opts.isKnownId(msg.sha256) || (owner !== undefined && owner !== item.key);
          if (owner === undefined) this.seen.set(msg.sha256, item.key);
          worker.postMessage({ type: 'PROCEED', jobId, proceed: !duplicate });
        } else if (msg.type === 'NEED_PASSWORD') {
          // A rejected prompt counts as "skip", so the worker is always answered and the batch cannot hang.
          void this.passwordFor(item, msg.reason, mode, tried, jobId)
            .catch(() => null)
            .then((password) => {
              // The job already ended (its worker crashed while the prompt was open): re-adding it to `active` would
              // leave an entry no worker ever confirms, and peers waiting on it would hang.
              if (!this.active.has(jobId)) return;
              tried = password;
              this.active.set(jobId, password);
              worker.postMessage({ type: 'PASSWORD_RESULT', jobId, password });
            });
        } else if (msg.type === 'DONE') {
          resolve({
            kind: 'done',
            sha256: msg.sha256,
            encrypted: msg.encrypted,
            usedPassword: tried !== null,
            outcome: msg.outcome,
          });
        } else if (msg.type === 'FAIL') {
          resolve({ kind: 'fail', code: msg.code });
        }
      };
      worker.postMessage({ type: 'PARSE', jobId, bytes, ...(tried !== null ? { password: tried } : {}) }, [bytes]);
    });
  }

  /** One prompt at a time; concurrent requests share it. A "skip" answer applies only to the file it named. */
  private async ask(item: ImportItem, reason: PasswordReason): Promise<string | null> {
    for (;;) {
      this.prompt ??= this.opts
        .askPassword({ reason, fileNames: [item.fileName] })
        .then((password) => ({ password, key: item.key }))
        .finally(() => {
          this.prompt = null;
        });
      const answer = await Promise.race([this.prompt, this.stopSignal.then(() => ({ password: null, key: item.key }))]);
      if (answer.password !== null || answer.key === item.key) return answer.password;
      if (this.batchPassword !== null) return this.batchPassword;
    }
  }

  /** `tried` is the password this job just used (null if none), so stale failures never clear a newer password. */
  private async passwordFor(
    item: ImportItem,
    reason: PasswordReason,
    mode: Mode,
    tried: string | null,
    jobId: number,
  ): Promise<string | null> {
    if (mode === 'retry') return null; // a wrong retry password: the end-of-batch loop asks again
    if (reason === 'INCORRECT' && !this.confirmed) await this.waitForPeers(jobId, tried);
    if (this.batchPassword !== null && this.batchPassword !== tried) {
      return this.batchPassword; // someone entered a newer password meanwhile: try that first
    }
    if (reason === 'NEED') {
      if (this.batchPassword !== null) return this.batchPassword;
    } else if (this.confirmed) {
      // The batch password works for other files, so this one needs a different password: ask at the end.
      this.deferred.push(item);
      return null;
    } else {
      this.batchPassword = null; // wrong first password: ask again (unlimited retries)
    }
    const password = await this.ask(item, reason);
    if (password !== null) this.batchPassword = password;
    return password;
  }

  /** A worker that fired `onerror` never answers again (e.g. its script failed to load), so swap in a fresh one. */
  private healthy(worker: WorkerLike): WorkerLike {
    if (!this.broken.has(worker)) return worker;
    worker.terminate();
    return this.opts.createWorker();
  }

  /** Uses slot 0 of `workers` and replaces it in place, so `run()`'s cleanup terminates the live worker. */
  private async retryDeferred(workers: WorkerLike[]): Promise<void> {
    let pending = [...this.deferred];
    while (pending.length > 0) {
      const password = await Promise.race([
        this.opts.askPassword({ reason: 'OTHER', fileNames: pending.map((i) => i.fileName) }).catch(() => null), // a rejected prompt is a skip, as for NEED_PASSWORD
        this.stopSignal,
      ]);
      if (password === null) {
        pending.forEach((i) => this.fail(i, 'PASSWORD'));
        return;
      }
      this.retryPassword = password;
      const still: ImportItem[] = [];
      for (const item of pending) {
        if (await this.process(workers[0]!, item, 'retry')) still.push(item);
        workers[0] = this.healthy(workers[0]!);
      }
      pending = still;
    }
  }
}
