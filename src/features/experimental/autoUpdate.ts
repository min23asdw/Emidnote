import type { PerfStatus } from './perfJobStore';

export interface StoredKeys {
  twelveKey: string;
  massiveKey: string;
  consent: boolean;
}

/**
 * Whether the page should start "update prices" by itself (user feedback: they forget to press it). Only once the
 * prices drawn on arrival from the device lack newer weeks, and only with a Massive key besides the Twelve Data key
 * and the user's consent: Massive makes an update a few grouped requests, not minutes of per-ticker ones.
 */
export function shouldAutoUpdate(status: PerfStatus, keys: StoredKeys): boolean {
  return (
    status.kind === 'ready' &&
    status.fromStore &&
    status.stale &&
    keys.consent &&
    !!keys.twelveKey.trim() &&
    !!keys.massiveKey.trim()
  );
}
