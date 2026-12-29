import { bumpDataRev } from '@/db/dataRev';
import type { EmidDB } from '@/db/dexie';
import { splitsInEffect } from '@/domain/stockSplits';
import { todayBangkok } from '@/domain/tax/w8ben';
import { trustedSplitIds } from '@/domain/trustedSplits';
import { readTaxSettings, updateTaxSettings } from '@/features/tax/taxStore';
import { readAllSplits } from './splitStore';

/**
 * Saves the splits Massive reported as answers, so the ledger, the tax pages and the
 * Excel export all use them without a question. Safe to run again: only what is missing is written. Returns how many
 * were added.
 */
export async function applyTrustedSplits(db: EmidDB): Promise<number> {
  const [txs, all, settings] = await Promise.all([db.transactions.toArray(), readAllSplits(db), readTaxSettings(db)]);
  const ids = trustedSplitIds(splitsInEffect(all, todayBangkok()), txs, settings.ignoredCorporateActions);
  if (!ids.length) return 0;
  await updateTaxSettings(db, (s) => ({
    ignoredCorporateActions: [...new Set([...s.ignoredCorporateActions, ...ids])],
  }));
  await bumpDataRev(db);
  return ids.length;
}

let started = false;

/**
 * Once when the app opens (right after an update loads it): with the user's consent and Massive key, fetches the
 * splits of the stocks they trade (once a New York day) and saves them as answers, so a user who already imported
 * everything gets the new calculation without opening any page. Splits fetched earlier are applied even without a key.
 * Always the user's own database, never the demo one; a locked or unreadable database is left alone.
 */
export async function autoApplySplits(db: EmidDB): Promise<void> {
  if (started) return;
  started = true;
  try {
    const txs = await db.transactions.toArray();
    if (!txs.length) return;
    const m = await import('@/features/experimental/massiveSplits');
    await m.refreshSplits(db, txs);
    await applyTrustedSplits(db);
  } catch {
    // Nothing to tell the user: the Review page shows what is in use, and the next visit tries again.
    started = false;
  }
}
