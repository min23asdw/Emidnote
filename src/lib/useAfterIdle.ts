import { useEffect, useState } from 'react';

/** Safari has no requestIdleCallback; a short timeout still lets the first paint land first. */
const FALLBACK_DELAY_MS = 200;

/**
 * False on the first render, true once the browser is idle after painting (or `timeout` ms have passed, whichever is
 * first). Used to start heavy, below-the-fold work, like the 250 KB chart chunk, only after the text the user reads
 * first is on screen, so it doesn't compete with that text for bandwidth or the main thread (Lighthouse LCP).
 * Once true it stays true.
 */
export function useAfterIdle(timeout = 1500): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready) return;
    const done = () => setReady(true);
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(done, { timeout });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(done, Math.min(FALLBACK_DELAY_MS, timeout));
    return () => window.clearTimeout(id);
  }, [ready, timeout]);
  return ready;
}
