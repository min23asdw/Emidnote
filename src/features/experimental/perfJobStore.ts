import { useSyncExternalStore } from 'react';
import type { PerfResult } from '@/domain/performance';
import type { PerfAnalytics } from '@/domain/perfAnalytics';

/**
 * State of the app-wide price fetch (`perfJob`), kept apart from the fetch code so the layout's progress pill can
 * read it without loading the fetcher (zod, IndexedDB) into the first-paint bundle.
 */

export interface TrailItem {
  symbol: string;
  /** NET: asked the provider · STORED: already on this device · MISSING: the provider doesn't have it ·
   * TICKER: it refused the exchange, so the price is the ticker's alone. */
  source: 'NET' | 'STORED' | 'MISSING' | 'TICKER';
}

export type PerfStatus =
  | { kind: 'idle' }
  | {
      kind: 'loading';
      done: number;
      total: number;
      current: string;
      /** Epoch ms when the per-minute quota frees a slot; null while not waiting. */
      waitUntil: number | null;
      trail: TrailItem[];
    }
  | {
      kind: 'ready';
      result: PerfResult | null;
      analytics: PerfAnalytics | null;
      requests: number;
      seen: boolean;
      /** Drawn from stored prices only (on arrival), without asking the network. */
      fromStore: boolean;
      /** fromStore: some series lack newer weeks; "update prices" would fetch them. */
      stale: boolean;
      /** fromStore: how many tickers "update prices" would ask the provider for (0 after a fetch). */
      pending: number;
      /** fromStore: rough minutes "update prices" would take. */
      etaMin: number;
      /** A Massive key is set but its grouped update failed; Twelve Data fetched those tickers instead. */
      /** Tickers whose exchange the provider refused: priced by ticker alone, which may be another listing. */
      tickerOnly: string[];
      bulkError: 'KEY' | 'LIMIT' | 'NETWORK' | 'BAD_RESPONSE' | 'UNAVAILABLE' | null;
    }
  | { kind: 'error'; error: PerfErrorKind; message: string };

/** Why a fetch failed (mirrors PriceError's kinds, plus anything unexpected). */
type PerfErrorKind = 'KEY' | 'LIMIT' | 'NOT_FOUND' | 'NETWORK' | 'BAD_RESPONSE' | 'UNKNOWN';

let status: PerfStatus = { kind: 'idle' };
let controller: AbortController | null = null;
const listeners = new Set<() => void>();

export const getController = (): AbortController | null => controller;
export const setController = (c: AbortController | null): void => {
  controller = c;
};

export function setPerfStatus(next: PerfStatus): void {
  status = next;
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

/** Listen to every status change (tests watch the progress this way). Returns the unsubscribe. */
export function onPerfStatus(listener: (s: PerfStatus) => void): () => void {
  return subscribe(() => listener(status));
}

export const usePerfJob = (): PerfStatus => useSyncExternalStore(subscribe, () => status);
export const perfJobStatus = (): PerfStatus => status;

/** The Experimental page has shown the result (the layout pill stops offering it). */
export function markPerfSeen(): void {
  if (status.kind === 'ready' && !status.seen) setPerfStatus({ ...status, seen: true });
}

export function cancelPerfJob(): void {
  controller?.abort();
  controller = null;
  setPerfStatus({ kind: 'idle' });
}
