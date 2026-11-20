import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '@/db/dexie';
import type { SourceDocument, Transaction } from '@/domain/types';
import type { TxRow } from '@/export/txRows';
import { cachedTx, loadTx } from './txCache';

export interface TxData {
  rows: TxRow[];
  transactions: Transaction[];
  docs: Map<string, SourceDocument>;
}

/** Every materialised transaction joined with its file; re-runs when an import or a decision changes the ledger. */
export function useTxData(): TxData | undefined {
  // The cached result is the first frame only; the query replaces it (and runs again after any write).
  return useLiveQuery(() => loadTx(getDb()), [], cachedTx(getDb().name));
}
