import { useEffect, useRef, useState } from 'react';
import { ask, useDataVersion } from '@/features/dashboard/dashboardClient';

const RECOUNT_MS = 1500;

export interface DecideCounts {
  /** Review items that need a decision. */
  decide: number;
  /** Split questions still unanswered (the cards on the import screen and the Review page). */
  splits: number;
}

/**
 * The "needs a decision" counts, for the nav badge and banners (spec §10.3.7). Building the Review list reads every
 * document, so it runs in the dashboard worker (never on the main thread), triggered by a cheap live signature, at
 * most once per 1.5 s (the last change is always counted).
 */
export function useDecideCounts(): DecideCounts {
  const version = useDataVersion();
  const [counts, setCounts] = useState<DecideCounts>({ decide: 0, splits: 0 });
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
        if (!cancelled && r.type === 'decide') setCounts({ decide: r.count, splits: r.splits });
      });
    }, due - now);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [version]);
  return counts;
}

/** Everything the Review page has waiting, for the nav badge. */
export function useDecideCount(): number {
  const c = useDecideCounts();
  return c.decide + c.splits;
}
