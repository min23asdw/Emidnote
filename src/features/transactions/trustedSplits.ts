import { bumpDataRev } from '@/db/dataRev';
import type { ISODate, Transaction } from '@/domain/types';
import type { EmidDB } from '@/db/dexie';
import { splitsInEffect } from '@/domain/stockSplits';
import { todayBangkok } from '@/domain/tax/w8ben';
import { OPENS, CLOSES } from '@/domain/lots';
import { trustedSplitIds } from '@/domain/trustedSplits';
import { readTaxSettings, updateTaxSettings } from '@/features/tax/taxStore';
import { addAutoNew, readAllSplits } from './splitStore';

/**
 * Stocks a monthly statement lists that no imported note trades (a stock bought before the first note, or whose notes
 * were never imported), with the first statement day each appears. A reverse split of such a stock is found from the
 * statements alone, so Massive is asked about it too.
 */
export async function readStatementSymbols(db: EmidDB): Promise<Map<string, ISODate>> {
  const [txs, docs] = await Promise.all([
    db.transactions.toArray(),
    db.documents.where('docType').equals('OFFSHORE_MONTHLY_STATEMENT').toArray(),
  ]);
  const traded = new Set(txs.filter((t) => !t.excludedReason && t.market === 'OFFSHORE').map((t) => t.symbol));
  const out = new Map<string, ISODate>();
  for (const d of docs) {
    if (d.ignoredAt || !d.statement?.holdings) continue;
    for (const h of d.statement.holdings) {
      if (traded.has(h.symbol)) continue;
      const cur = out.get(h.symbol);
      if (!cur || d.statement.asOf < cur) out.set(h.symbol, d.statement.asOf);
    }
  }
  return out;
}

/** The stock and the split day an answer id (ANSWER or PIN) is about. */
function idStockDay(id: string): [string, string] {
  const p = id.split('|');
  return [p[1] ?? '', (p[0] === 'PIN' ? p[3] : p[2]) ?? ''];
}

/** Shares left the day before `day` by the notes' own counts (statement-only stocks count as held). */
function heldOn(txs: readonly Transaction[], statementOnly: ReadonlyMap<string, string>, symbol: string, day: string) {
  if (statementOnly.has(symbol)) return true;
  let units = 0;
  for (const t of txs) {
    if (t.symbol !== symbol || t.market !== 'OFFSHORE' || t.excludedReason || t.option || t.tradeDate >= day) continue;
    if (OPENS.has(t.type)) units += Number(t.units);
    else if (CLOSES.has(t.type)) units -= Number(t.units);
  }
  return units > 1e-6;
}

/**
 * Saves the splits Massive reported as answers, so the ledger, the tax pages and the
 * Excel export all use them without a question. Safe to run again: only what is missing is written. Returns how many
 * were added.
 */
export async function applyTrustedSplits(db: EmidDB): Promise<number> {
  const [txs, all, settings, held] = await Promise.all([
    db.transactions.toArray(),
    readAllSplits(db),
    readTaxSettings(db),
    readStatementSymbols(db),
  ]);
  const ids = trustedSplitIds(splitsInEffect(all, todayBangkok()), txs, settings.ignoredCorporateActions, held);
  if (!ids.length) return 0;
  await updateTaxSettings(db, (s) => ({
    ignoredCorporateActions: [...new Set([...s.ignoredCorporateActions, ...ids])],
  }));
  // Only splits that changed a position are worth a pop-up (a stock sold out before the day is saved, but silent).
  const told = ids.filter((id) => heldOn(txs, held, ...idStockDay(id)));
  if (told.length) await addAutoNew(db, told);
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
    if (!txs.length) {
      started = false; // notes imported later in this visit are still looked at on the next call
      return;
    }
    const m = await import('@/features/experimental/massiveSplits');
    await m.refreshSplits(db, txs);
    await applyTrustedSplits(db);
  } catch {
    // Nothing to tell the user: the Review page shows what is in use, and the next visit tries again.
    started = false;
  }
}
