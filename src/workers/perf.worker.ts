/// <reference lib="webworker" />
import { computePerf } from '@/features/experimental/perfCompute';
import type { PerfFromWorker, PerfToWorker } from '@/features/experimental/perfClient';

declare const self: DedicatedWorkerGlobalScope;

/** The Experimental page's performance and analytics off the main thread (about 650 ms at 400 symbols / 20,000 trades). */
self.onmessage = (e: MessageEvent<PerfToWorker>) => {
  const { id, req } = e.data;
  let out: PerfFromWorker;
  try {
    out = { id, ok: true, out: computePerf(req) };
  } catch (err) {
    out = { id, ok: false, message: err instanceof Error ? err.message : String(err) };
  }
  self.postMessage(out);
};
