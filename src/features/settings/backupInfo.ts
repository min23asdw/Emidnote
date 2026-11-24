import { BackupFormatError, type ConflictPolicy, type RestorePlan, TABLES } from '@/db/backup';
import { PassphraseError } from '@/db/crypto';

export type BackupErrorKind = 'quota' | 'wrongPassphrase' | 'invalid' | 'unknown';

/** Sorts a backup or restore failure into a cause the user can act on. */
export function classifyBackupError(e: unknown): BackupErrorKind {
  if (e instanceof PassphraseError) return 'wrongPassphrase';
  if (e instanceof BackupFormatError) return 'invalid';
  const name = (e as { name?: unknown } | null)?.name;
  return name === 'QuotaExceededError' ? 'quota' : 'unknown';
}

/** Rows a restore writes over: transactions are rebuilt by the ledger, not written, unless the device is empty. */
export function overwriteCount(plan: RestorePlan): number {
  return TABLES.filter((n) => plan.emptyTarget || n !== 'transactions').reduce(
    (sum, n) => sum + plan.tables[n].conflict,
    0,
  );
}

export interface RestoreCounts {
  added: number;
  replaced: number;
}

export function restoreCounts(plan: RestorePlan, policy: ConflictPolicy): RestoreCounts {
  const written = TABLES.filter((n) => plan.emptyTarget || n !== 'transactions');
  return {
    added: written.reduce((sum, n) => sum + plan.tables[n].added, 0),
    replaced: policy === 'replace' ? overwriteCount(plan) : 0,
  };
}
