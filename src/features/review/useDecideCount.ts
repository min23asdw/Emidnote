import { useEffect, useRef, useState } from 'react';
import { ask, useDataVersion } from '@/features/dashboard/dashboardClient';

const RECOUNT_MS = 1500;

/**
 * Just the "needs a decision" count, for the nav badge and banners (spec §10.3.7). Building the Review list reads
 * every document, so it runs in the dashboard worker (never on the main thread), triggered by a cheap live
 * signature, at most once per 1.5 s (the last change is always counted).
 */
export function useDecideCount(): number {
  const version = useDataVersion();
  const [count, setCount] = useState(0);
  const last = useRef(0);
  useEffect(() => {
    if (version === undefined) return;
    let cancelled = false;
    // Reserve the next slot when scheduling, so a burst of writes yields at most one recount per RECOUNT_MS.
    const now = Date.now();
    const due = Math.max(now, last.current + RECOUNT_MS);
    last.current = due;
    const timer = setTimeout(() => {
      void ask({ type: 'decide', version }).then((r) => {
        if (!cancelled && r.type === 'decide') setCount(r.count);
      });
    }, due - now);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [version]);
  return count;
}
