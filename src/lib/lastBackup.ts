import { readPref, writePref } from './safeStorage';

const KEY = 'emidnote.lastBackup';
const DAY_MS = 24 * 60 * 60 * 1000;
/** A backup older than this (or none at all) earns a quiet reminder on the tax page. */
export const BACKUP_STALE_DAYS = 30;

/** Time of the last successful backup, or null when never made or the stored value is not a sane timestamp. */
export function readLastBackup(now = Date.now()): number | null {
  const v = readPref<unknown>(KEY, null);
  // A value from the future (clock change, tampering) is not trusted either.
  return typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= now + DAY_MS ? v : null;
}

export function recordBackup(now = Date.now()): void {
  writePref(KEY, now);
}

/** Whole days since `last`, never negative. */
export function daysSince(last: number, now = Date.now()): number {
  return Math.max(0, Math.floor((now - last) / DAY_MS));
}

export function backupReminderDue(last: number | null, hasData: boolean, now = Date.now()): boolean {
  if (!hasData) return false;
  return last === null || daysSince(last, now) > BACKUP_STALE_DAYS;
}
