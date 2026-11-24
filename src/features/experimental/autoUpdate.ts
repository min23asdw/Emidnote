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
export function shouldAutoUpdate(status: PerfStatus, keys: StoredKeys, held = false): boolean {
  return (
    !held &&
    status.kind === 'ready' &&
    status.fromStore &&
    status.stale &&
    keys.consent &&
    !!keys.twelveKey.trim() &&
    !!keys.massiveKey.trim()
  );
}

/** Set once the user stops a fetch, app-wide so leaving the page and coming back keeps it: stopping redraws from the
 * stored prices, which are stale again, and the page would start the update by itself at once (user feedback: the
 * stop button didn't stop). Lifted only when the user starts a fetch themselves. */
let held = false;
export const holdAutoUpdate = (): void => {
  held = true;
};
export const releaseAutoUpdate = (): void => {
  held = false;
};
export const autoUpdateHeld = (): boolean => held;
