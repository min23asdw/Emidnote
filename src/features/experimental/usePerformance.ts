import { useEffect, useState } from 'react';
import { ask, useDataVersion } from '@/features/dashboard/dashboardClient';
import type { PerfLedger } from './perfJob';

/**
 * The user's offshore trades (from the dashboard worker) for the Experimental page. Fetching prices is the app-wide
 * job in `perfJob`; nothing is fetched until the user starts it.
 */
export function usePerfLedger(): { ledger: PerfLedger | null; failed: boolean } {
  const version = useDataVersion();
  const [ledger, setLedger] = useState<PerfLedger | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (version === undefined) return;
    let current = true;
    void ask({ type: 'perf', version }).then((r) => {
      if (!current) return;
      if (r.type === 'perf') {
        setLedger({ trades: r.trades, splits: r.splits });
        setFailed(false);
      } else setFailed(true);
    });
    return () => {
      current = false;
    };
  }, [version]);

  return { ledger, failed };
}
