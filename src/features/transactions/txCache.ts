import Dexie from 'dexie';
import type { EmidDB } from '@/db/dexie';
import { vaultKeys } from '@/db/vault';
import { buildTxRows } from '@/export/txRows';
import type { TxData } from './useTxData';

/**
 * The Transactions page's last result, kept in memory so reopening the page draws at once. One entry only: it belongs
 * to one database (user's or the tour's demo) and one set of vault keys, and a different database replaces it, so the
 * two never mix. The page's live query still re-reads and replaces it, so the cache only ever fills the first frame.
 */
interface Entry {
  db: string;
  keys: unknown;
  data: TxData;
}

let entry: Entry | undefined;
/** Bumped on every write, so a read that started before a write is not stored after it. */
let generation = 0;

// Any committed write (this tab or another) drops the entry: it is never shown after the data changed.
Dexie.on('storagemutated', () => {
  generation++;
  entry = undefined;
});

/** The kept result for this database, or undefined (other database, locked/unlocked since, or changed since). */
export function cachedTx(dbName: string): TxData | undefined {
  return entry && entry.db === dbName && entry.keys === vaultKeys() ? entry.data : undefined;
}

/** Reads and joins the ledger from `db`, and keeps it unless a write landed meanwhile or it is empty. */
export async function loadTx(db: EmidDB): Promise<TxData> {
  const started = generation;
  const keys = vaultKeys();
  const [transactions, documents] = await Promise.all([db.transactions.toArray(), db.documents.toArray()]);
  const docs = new Map(documents.map((d) => [d.id, d]));
  const data: TxData = { rows: buildTxRows(transactions, docs), transactions, docs };
  // Empty: the demo database may not be seeded yet; don't pin an empty page.
  if (started === generation && keys === vaultKeys() && transactions.length > 0) entry = { db: db.name, keys, data };
  return data;
}

/** Test hook: forget the entry. */
export function clearTxCache(): void {
  entry = undefined;
}
