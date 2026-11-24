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
  /** The closes fetched, thinned for the progress view's showcase chart; absent when there is no series. */
  spark?: readonly number[];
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
      /** Drawn from the series in hand so far (prices still to come are valued at own trade prices); null until
       * the first draw. No analytics: risk figures over flat placeholder prices would read too calm. */
      preview: PerfResult | null;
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
      /** Tickers whose exchange the provider refused: priced by ticker alone, which may be another listing. */
      tickerOnly: string[];
      /** A Massive key is set but its grouped update failed; Twelve Data fetched those tickers instead. */
      bulkError: 'KEY' | 'LIMIT' | 'NETWORK' | 'BAD_RESPONSE' | 'UNAVAILABLE' | 'TIMEOUT' | null;
    }
  | { kind: 'error'; error: PerfErrorKind; message: string };

/** Why a fetch failed (mirrors PriceError's kinds, plus anything unexpected). */
type PerfErrorKind = 'KEY' | 'LIMIT' | 'NOT_FOUND' | 'NETWORK' | 'BAD_RESPONSE' | 'TIMEOUT' | 'OFFLINE' | 'UNKNOWN';

let status: PerfStatus = { kind: 'idle' };
/** What the page last drew, kept through a cancel or an error so the charts stay up. */
let shownResult: PerfResult | null = null;
let shownReady: { result: PerfResult; analytics: PerfAnalytics } | null = null;
let controller: AbortController | null = null;
const listeners = new Set<() => void>();

export const getController = (): AbortController | null => controller;
export const setController = (c: AbortController | null): void => {
  controller = c;
};

export function setPerfStatus(next: PerfStatus): void {
  status = next;
  if (next.kind === 'ready') {
    shownResult = next.result;
    shownReady = next.result && next.analytics ? { result: next.result, analytics: next.analytics } : null;
  } else if (next.kind === 'loading' && next.preview) shownResult = next.preview;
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

export interface LastDrawn {
  /** The latest performance drawn: the finished one, or a preview while a fetch runs. */
  result: PerfResult | null;
  /** The latest finished run's result with its analytics (they belong together: drawn from the same series). */
  ready: { result: PerfResult; analytics: PerfAnalytics } | null;
}

/** What was last drawn; it changes only together with the status, so reading it while rendering is safe. */
export const lastDrawn = (): LastDrawn => ({ result: shownResult, ready: shownReady });

/** The Experimental page has shown the result (the layout pill stops offering it). */
export function markPerfSeen(): void {
  if (status.kind === 'ready' && !status.seen) setPerfStatus({ ...status, seen: true });
}

export function cancelPerfJob(): void {
  controller?.abort();
  controller = null;
  setPerfStatus({ kind: 'idle' });
}

/** Forget what was drawn (the status is left to the caller). */
export function forgetDrawn(): void {
  shownResult = null;
  shownReady = null;
}

/** Stop and forget what was drawn: the prices it came from were deleted. */
export function resetPerfJob(): void {
  forgetDrawn();
  cancelPerfJob();
}
