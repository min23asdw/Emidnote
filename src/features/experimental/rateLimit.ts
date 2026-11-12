/** Per-minute request quotas of the free price plans (Twelve Data 8, Massive 5), kept in the browser. */

const MINUTE_MS = 60_000;

export const wait = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const onAbort = () => {
      clearTimeout(id);
      reject(signal!.reason);
    };
    const id = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });

export type Slot = (signal?: AbortSignal, onWait?: (ms: number) => void) => Promise<void>;

/** Waits until one more request fits in the last minute's quota, then counts it. */
export function perMinuteLimiter(perMinute: number): Slot {
  let sent: number[] = [];
  return async (signal, onWait) => {
    for (;;) {
      signal?.throwIfAborted();
      const now = Date.now();
      sent = sent.filter((t) => now - t < MINUTE_MS);
      if (sent.length < perMinute) {
        sent = [...sent, now];
        return;
      }
      const ms = MINUTE_MS - (now - sent[0]!) + 250;
      onWait?.(ms);
      await wait(ms, signal);
    }
  };
}
