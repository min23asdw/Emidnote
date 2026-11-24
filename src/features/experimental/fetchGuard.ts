/** How long one price request may take before it is given up (a stalled connection otherwise waits for ever). */
export const FETCH_TIMEOUT_MS = 15_000;

export interface FetchGuard {
  /** Aborts when the caller's signal does, or when the time is up. */
  signal: AbortSignal;
  /** The time ran out (as opposed to the user cancelling). */
  timedOut(): boolean;
  /** Stops the timer; call once the request has finished either way. */
  release(): void;
}

/** The caller's signal combined with a timeout, without relying on AbortSignal.any (missing in older browsers). */
export function guardSignal(user?: AbortSignal, ms: number = FETCH_TIMEOUT_MS): FetchGuard {
  const ctl = new AbortController();
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    ctl.abort();
  }, ms);
  const onUser = () => ctl.abort(user?.reason);
  if (user?.aborted) ctl.abort(user.reason);
  else user?.addEventListener('abort', onUser, { once: true });
  return {
    signal: ctl.signal,
    timedOut: () => late && !user?.aborted,
    release: () => {
      clearTimeout(timer);
      user?.removeEventListener('abort', onUser);
    },
  };
}

/** No connection at all, so a fetch can only fail. */
export const isOffline = (): boolean => typeof navigator !== 'undefined' && navigator.onLine === false;
