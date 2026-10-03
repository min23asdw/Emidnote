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
  /** sha256 → the file that claimed it first in this batch (a retried file must not look like its own duplicate). */
  private readonly seen = new Map<string, string>();
  private readonly states = new Map<string, FileState>();
  private persistChain: Promise<unknown> = Promise.resolve();
  private nextJobId = 1;

  constructor(private readonly opts: CoordinatorOptions) {}

  async run(items: readonly ImportItem[]): Promise<BatchSummary> {
    items.forEach((i) => this.setState(i.key, 'queued'));
    const workers = Array.from({ length: Math.max(1, Math.min(this.opts.poolSize, items.length)) }, () =>
      this.opts.createWorker(),
    );
    try {
      const queue = [...items];
      await Promise.all(
        workers.map(async (w) => {
          for (let item = queue.shift(); item; item = queue.shift()) await this.process(w, item, 'batch');
        }),
      );
      await this.retryDeferred(workers[0]!);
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

  /** Returns true when the file still waits for a (different) password. */
  private async process(worker: WorkerLike, item: ImportItem, mode: Mode): Promise<boolean> {
    this.setState(item.key, 'reading');
    let bytes: ArrayBuffer;
    try {
      bytes = await item.read();
    } catch {
      this.setState(item.key, 'failed');
      return false;
    }
    this.setState(item.key, 'parsing');
    const result = await this.runJob(worker, item, bytes, mode);
    if (result.kind === 'fail') {
      const waiting = result.code === 'PASSWORD_SKIPPED' && (mode === 'retry' || this.deferred.includes(item));
      this.setState(item.key, waiting ? 'queued' : result.code === 'PASSWORD_SKIPPED' ? 'skipped' : 'failed');
      return waiting;
    }
    if (result.outcome.kind === 'duplicate') {
      this.setState(item.key, 'duplicate');
      return false;
    }
    // Only a file that actually needed our password proves it right (owner-only encryption opens without one).
    if (result.encrypted && result.usedPassword) this.confirmed = true;
    const parsed: ParsedFile = { item, sha256: result.sha256, encrypted: result.encrypted, outcome: result.outcome };
    const persisted = this.persistChain.then(() => this.opts.onParsed(parsed));
    this.persistChain = persisted.catch(() => undefined);
    try {
      this.setState(item.key, await persisted);
    } catch {
      this.setState(item.key, 'failed');
    }
    return false;
  }

  private runJob(worker: WorkerLike, item: ImportItem, bytes: ArrayBuffer, mode: Mode): Promise<JobResult> {
    const jobId = this.nextJobId++;
    let tried: string | null = mode === 'retry' ? this.retryPassword : this.batchPassword;
    return new Promise((resolve) => {
      worker.onerror = () => resolve({ kind: 'fail', code: 'CORRUPT' });
      worker.onmessage = (e: MessageEvent<FromWorker>) => {
        const msg = e.data;
        if (msg.jobId !== jobId) return;
        if (msg.type === 'HASHED') {
          const owner = this.seen.get(msg.sha256);
          const duplicate = this.opts.isKnownId(msg.sha256) || (owner !== undefined && owner !== item.key);
          if (owner === undefined) this.seen.set(msg.sha256, item.key);
          worker.postMessage({ type: 'PROCEED', jobId, proceed: !duplicate });
        } else if (msg.type === 'NEED_PASSWORD') {
          void this.passwordFor(item, msg.reason, mode, tried).then((password) => {
            tried = password;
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
      const answer = await this.prompt;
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
  ): Promise<string | null> {
    if (mode === 'retry') return null; // a wrong retry password: the end-of-batch loop asks again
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

  private async retryDeferred(worker: WorkerLike): Promise<void> {
    let pending = [...this.deferred];
    while (pending.length > 0) {
      const password = await this.opts.askPassword({ reason: 'OTHER', fileNames: pending.map((i) => i.fileName) });
      if (password === null) {
        pending.forEach((i) => this.setState(i.key, 'skipped'));
        return;
      }
      this.retryPassword = password;
      const still: ImportItem[] = [];
      for (const item of pending) if (await this.process(worker, item, 'retry')) still.push(item);
      pending = still;
    }
  }
}
