import type { LedgerResult } from '@/domain/lots';
import type { TaxModel, TaxModelInput } from '@/domain/tax/model';

/**
 * The tax model as it comes back from the worker: everything the page shows, but only the unmatched sales of the
 * ledger. Copying every lot and match across the worker boundary on each change would cost the main thread what the
 * worker saved.
 */
export type TaxView = Omit<TaxModel, 'ledger'> & { ledger: Pick<LedgerResult, 'unmatched'> };

/** `version` is a cheap signature of the ledger tables; the worker re-reads transactions and statements only on change. */
export interface TaxToWorker {
  id: number;
  version: string;
  input: Omit<TaxModelInput, 'transactions' | 'statements'>;
}

export type TaxFromWorker =
  | { id: number; type: 'model'; model: TaxView; ms: { read: number; build: number } }
  | { id: number; type: 'error'; message: string };
