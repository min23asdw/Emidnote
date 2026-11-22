import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type EmidDB } from '@/db/dexie';
import { backupFile, exportBackup, hashDatabase, readBackupFile, restoreBackup } from '@/db/backup';
import { saveTaxYear, saveThaiDividend } from '@/features/tax/taxStore';
import type { TaxYear, ThaiDividend } from '@/domain/tax/types';

/** Thai dividends and the per-year option survive backup → wipe → restore, and older backups without them restore. */

let db: EmidDB;
let n = 0;
beforeEach(() => {
  db = openDb(`backup-thai-${n++}`);
});
afterEach(async () => {
  await db.delete();
});

const DIVS: ThaiDividend[] = [
  {
    id: 'td-1',
    symbol: 'PTT',
    payDate: '2026-04-25',
    grossTHB: '1000.00',
    whtTHB: '100.00',
    creditRate: '30',
    source: 'MANUAL',
  },
  {
    id: 'td-2',
    symbol: 'KBANK',
    payDate: '2026-05-10',
    grossTHB: '2500.50',
    whtTHB: '250.05',
    creditRate: '20',
    note: 'special dividend, paid twice',
    source: 'MANUAL',
  },
];
const YEAR: TaxYear = { year: 2026, otherIncome: [], deductions: [], thaiDividendOption: 'INCLUDE' };

async function seed() {
  for (const d of DIVS) await saveThaiDividend(db, d);
  await saveTaxYear(db, YEAR);
}

async function wipe() {
  const name = db.name;
  await db.delete();
  db = openDb(name);
}

describe('backup → wipe → restore of Thai dividends', () => {
  it('restores the table row for row and the year option, with the same fingerprint', async () => {
    await seed();
    const before = await hashDatabase(db);
    const file = await backupFile(await exportBackup(db));
    await wipe();
    expect(await db.thaiDividends.count()).toBe(0);

    const plan = await restoreBackup(db, await readBackupFile(file));
    expect(plan.emptyTarget).toBe(true);
    expect((await db.thaiDividends.orderBy('id').toArray()).map((d) => d.id)).toEqual(['td-1', 'td-2']);
    expect(await db.thaiDividends.toArray()).toEqual(expect.arrayContaining(DIVS));
    expect((await db.thaiDividends.get('td-2'))!.note).toBe('special dividend, paid twice');
    expect((await db.thaiDividends.get('td-1'))!.creditRate).toBe('30');
    expect((await db.taxYears.get(2026))!.thaiDividendOption).toBe('INCLUDE');
    expect(await hashDatabase(db)).toBe(before);
  });

  it('survives an encrypted backup too', async () => {
    await seed();
    const file = await backupFile(await exportBackup(db), 'pass phrase');
    await wipe();
    await restoreBackup(db, await readBackupFile(file, 'pass phrase'));
    expect(await db.thaiDividends.count()).toBe(2);
    expect((await db.taxYears.get(2026))!.thaiDividendOption).toBe('INCLUDE');
  });

  it('restores an older backup that has no thaiDividends key, leaving the table empty', async () => {
    await seed();
    const backup = await exportBackup(db);
    const { thaiDividends: _dropped, ...older } = backup.tables;
    void _dropped;
    const bytes = new TextEncoder().encode(JSON.stringify({ ...backup, schemaVersion: 2, tables: older }));
    expect(JSON.stringify(older)).not.toContain('thaiDividends');
    await wipe();

    const restored = await readBackupFile(bytes);
    expect(restored.tables.thaiDividends).toEqual([]);
    await restoreBackup(db, restored);
    expect(await db.thaiDividends.count()).toBe(0);
    // The rest of the backup still came back; the older year simply has no option when it never had one.
    expect((await db.taxYears.get(2026))!.year).toBe(2026);
  });
});
