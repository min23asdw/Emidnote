// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { BackupFormatError, TABLES, type RestorePlan } from '@/db/backup';
import { PassphraseError } from '@/db/crypto';
import { classifyBackupError, overwriteCount, restoreCounts } from '@/features/settings/backupInfo';
import { backupReminderDue, daysSince, readLastBackup, recordBackup } from '@/lib/lastBackup';

const DAY = 86_400_000;

function plan(over: Partial<Record<string, { added: number; same: number; conflict: number }>>, emptyTarget = false) {
  const tables = Object.fromEntries(
    TABLES.map((n) => [n, over[n] ?? { added: 0, same: 0, conflict: 0 }]),
  ) as RestorePlan['tables'];
  return { emptyTarget, tables } as RestorePlan;
}

describe('last backup time', () => {
  beforeEach(() => localStorage.clear());
  it('is null until a backup is recorded, then reads back', () => {
    expect(readLastBackup(1000)).toBeNull();
    recordBackup(500);
    expect(readLastBackup(1000)).toBe(500);
  });
  it('ignores junk and future values', () => {
    for (const bad of ['"x"', '-5', '0', 'null', '{}', String(10 * DAY)]) {
      localStorage.setItem('emidnote.lastBackup', bad);
      expect(readLastBackup(1000)).toBeNull();
    }
  });
  it('counts whole days', () => {
    expect(daysSince(0, 3 * DAY + 5)).toBe(3);
    expect(daysSince(10 * DAY, 0)).toBe(0);
  });
  it('reminds only with data, and when never backed up or older than 30 days', () => {
    const now = 100 * DAY;
    expect(backupReminderDue(null, false, now)).toBe(false);
    expect(backupReminderDue(null, true, now)).toBe(true);
    expect(backupReminderDue(now - 30 * DAY, true, now)).toBe(false);
    expect(backupReminderDue(now - 31 * DAY, true, now)).toBe(true);
    expect(backupReminderDue(now - DAY, true, now)).toBe(false);
  });
});

describe('restore counts', () => {
  it('overwrite count skips transactions on a non-empty device', () => {
    const p = plan({ documents: { added: 0, same: 1, conflict: 2 }, transactions: { added: 0, same: 0, conflict: 5 } });
    expect(overwriteCount(p)).toBe(2);
  });
  it('replaced is only counted for the replace policy', () => {
    const p = plan({ documents: { added: 3, same: 0, conflict: 2 } });
    expect(restoreCounts(p, 'keep')).toEqual({ added: 3, replaced: 0 });
    expect(restoreCounts(p, 'replace')).toEqual({ added: 3, replaced: 2 });
  });
});

describe('backup error mapping', () => {
  it('names the cause', () => {
    expect(classifyBackupError(new DOMException('full', 'QuotaExceededError'))).toBe('quota');
    expect(classifyBackupError(new PassphraseError('INCORRECT'))).toBe('wrongPassphrase');
    expect(classifyBackupError(new BackupFormatError(['x']))).toBe('invalid');
    expect(classifyBackupError(new Error('boom'))).toBe('unknown');
    expect(classifyBackupError(null)).toBe('unknown');
  });
});
