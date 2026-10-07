import type { LedgerResult } from '@/domain/lots';
import type { TaxModel, TaxModelInput } from '@/domain/tax/model';
import type { PackFormat } from '@/export/taxPack/make';

/**
 * The tax model as it comes back from the worker: everything the page shows, but only the unmatched sales of the
 * ledger. Copying every lot and match across the worker boundary on each change would cost the main thread what the
 * worker saved.
 */
export type TaxView = Omit<TaxModel, 'ledger' | 'movements'> & { ledger: Pick<LedgerResult, 'unmatched'> };

/** `version` is a cheap signature of the ledger tables; the worker re-reads transactions and statements only on change. */
export interface TaxToWorker {
  id: number;
  version: string;
  input: Omit<TaxModelInput, 'transactions' | 'statements'>;
  /** M7: build the tax pack of this year from the same model instead of returning the model. */
  pack?: TaxPackRequest;
  /** M8: the record key while encryption at rest is unlocked (spec §9.3); the worker has no other copy. */
  vault?: Uint8Array | null;
  /** The database to read: the user's own, or the demo one during the tour. */
  db: string;
}

export interface TaxPackRequest {
  year: number;
  format: PackFormat;
  /** ISO instant, from the page, so the cover shows the user's "now". */
  createdAt: string;
  taxpayerName?: string;
}

export type TaxFromWorker =
  | { id: number; type: 'model'; model: TaxView; ms: { read: number; build: number } }
  | { id: number; type: 'pack'; file: ArrayBuffer; name: string; mime: string }
  | { id: number; type: 'error'; message: string };
