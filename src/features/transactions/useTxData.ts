import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '@/db/dexie';
import type { SourceDocument, Transaction } from '@/domain/types';
import { buildTxRows, type TxRow } from '@/export/txRows';

export interface TxData {
  rows: TxRow[];
  transactions: Transaction[];
  docs: Map<string, SourceDocument>;
}

/** Every materialised transaction joined with its file; re-runs when an import or a decision changes the ledger. */
export function useTxData(): TxData | undefined {
  return useLiveQuery(async () => {
    const db = getDb();
    const [transactions, documents] = await Promise.all([db.transactions.toArray(), db.documents.toArray()]);
    const docs = new Map(documents.map((d) => [d.id, d]));
    return { rows: buildTxRows(transactions, docs), transactions, docs };
  });
}
