import type { ISODate } from '@/domain/types';
import type { DashboardModel, DashFilters } from '@/features/dashboard/model';
import type { PerfSplit, PerfTrade } from '@/domain/performance';

/** Ledger facts shown above the Dashboard (and used by tests). */
export interface LedgerStats {
  documents: number;
  counted: number;
  needsReview: number;
  lastTrade?: ISODate;
}

/**
 * `version` is a cheap signature of the database (row counts) computed on the main thread by a live query; the
 * worker re-reads IndexedDB only when it changes.
 */
export type DashToWorker = (
  | { type: 'model'; id: number; version: string; filters: DashFilters; today: ISODate; sample: boolean }
  | { type: 'decide'; id: number; version: string }
  /** Experimental network page: offshore trades after ticker changes, with the splits the ledger applies. */
  | { type: 'perf'; id: number; version: string }
) & {
  /** M8: the record key while encryption at rest is unlocked (spec §9.3); the worker has no other copy. */
  vault?: Uint8Array | null;
};

export type ModelSection = Exclude<keyof DashboardModel, 'empty' | 'tradeCount' | 'currency'>;

export type DashFromWorker =
  | {
      type: 'model';
      id: number;
      model: DashboardModel;
      /** Hash of each section, so the page can keep unchanged sections (and their charts) as they are. */
      hashes: Partial<Record<ModelSection, string>>;
      stats: LedgerStats;
      hasThai: boolean;
      /** Where the time went, for the performance test. */
      ms: { read: number; build: number };
    }
  | { type: 'decide'; id: number; count: number; splits: number }
  | { type: 'perf'; id: number; trades: PerfTrade[]; splits: PerfSplit[] }
  | { type: 'error'; id: number; message: string };
