import Dexie from 'dexie';
import { DEMO_DB_NAME, getRealDb } from '@/db/dexie';
import { wipeAll } from '@/db/repository';
import { setVaultKeys } from '@/db/vault';
import { announceVaultChange } from './vaultState';
import { deletePriceDb } from '@/features/experimental/priceStore';

export interface WipeCounts {
  documents: number;
  transactions: number;
}

/** What a wipe would delete, for the confirmation text. Index counts only; null when the database can't be read. */
export async function countWipeTargets(): Promise<WipeCounts | null> {
  try {
    const db = getRealDb();
    const [documents, transactions] = await Promise.all([db.documents.count(), db.transactions.count()]);
    return { documents, transactions };
  } catch {
    return null;
  }
}

/**
 * Spec §9.5 "Wipe all": the database, localStorage, the service worker and its caches. Works while locked too: a
 * forgotten passphrase leaves no other way back (spec §9.3), and deleting needs no key.
 */
export async function wipeEverything(): Promise<void> {
  setVaultKeys(null);
  await wipeAll(getRealDb());
  // The tour's sample data goes too (no user data in it, but "everything" means everything).
  await Dexie.delete(DEMO_DB_NAME);
  // Weekly prices from the Experimental network page (the tickers in it say what the user held).
  await deletePriceDb();
  // Then other tabs reload instead of showing (and holding a key for) data that is gone. Not before: a tab that
  // reloads mid-delete would open the database again.
  announceVaultChange();
  try {
    localStorage.clear();
  } catch {
    // storage unavailable: nothing to clear
  }
  const regs = (await navigator.serviceWorker?.getRegistrations?.()) ?? [];
  await Promise.all(regs.map((r) => r.unregister()));
  const keys = (await globalThis.caches?.keys?.()) ?? [];
  await Promise.all(keys.map((k) => caches.delete(k)));
}
