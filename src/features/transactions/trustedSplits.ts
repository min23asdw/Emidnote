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
