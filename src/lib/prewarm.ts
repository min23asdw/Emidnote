/**
 * Work drawn ahead of time, one piece per idle moment, only while someone has switched it on (the guided tour, once a
 * stop has settled). User feedback: the tour's spotlight stuttered as it scrolled to the next stop, because the charts
 * coming into view were drawn right then (one 50–150 ms task each). While the user reads a stop, the charts further
 * down are drawn instead, so the next scroll has nothing left to draw.
 *
 * Off, nothing runs: queued work waits (and is dropped when its owner unmounts). Each piece runs in its own idle
 * callback, so one long piece never stacks onto another.
 */

type Job = () => void;

/** Safari has no requestIdleCallback. */
const FALLBACK_DELAY_MS = 50;

const queue: Job[] = [];
let enabled = false;
let scheduled = false;

function schedule(): void {
  if (scheduled || !enabled || queue.length === 0 || typeof window === 'undefined') return;
  scheduled = true;
  const run = () => {
    scheduled = false;
    if (!enabled) return;
    queue.shift()?.();
    schedule();
  };
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(run);
  else window.setTimeout(run, FALLBACK_DELAY_MS);
}

/** Switches the queue on (it drains, one piece per idle moment) or off (it waits). */
export function setPrewarm(on: boolean): void {
  enabled = on;
  schedule();
}

/** Queues `job`; the returned function takes it off the queue (call it on unmount, or once the job is not needed). */
export function prewarm(job: Job): () => void {
  queue.push(job);
  schedule();
  return () => {
    const i = queue.indexOf(job);
    if (i >= 0) queue.splice(i, 1);
  };
}
