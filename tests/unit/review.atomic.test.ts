import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDb, type EmidDB } from '@/db/dexie';
import { reconcileLedger, saveDocument, toSourceDocument } from '@/db/repository';
import { parseDocument } from '@/parsers';
import { deleteRow, editRow, ignoreFile } from '@/review/actions';
import { brokenTotal } from '../fixtures/cases';
import { pagesOf } from './helpers';

let db: EmidDB;
let n = 0;
beforeEach(async () => {
  db = openDb(`review-atomic-${n++}`);
  const outcome = parseDocument(await pagesOf(brokenTotal));
  await saveDocument(
    db,
    toSourceDocument('b', true, outcome, {
      fileName: 'Dime_offshore_confirmationNote_x.pdf',
      fileSize: 1,
      importBatchId: 'b',
      importedAt: new Date(Date.UTC(2026, 9, 4)).toISOString(),
    }),
  );
  await reconcileLedger(db);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await db.delete();
});

describe('review decisions are atomic (QA E7)', () => {
  it('a reconcile failure rolls the document patch and audit entry back', async () => {
    const before = (await db.documents.get('b'))!;
    const auditBefore = await db.audit.count();
    vi.spyOn(db.transactions, 'bulkPut').mockRejectedValue(new Error('boom'));
    vi.spyOn(db.transactions, 'bulkDelete').mockRejectedValue(new Error('boom'));
    await expect(ignoreFile(db, 'b')).rejects.toThrow();
    const after = (await db.documents.get('b'))!;
    expect(after.ignoredAt).toBeUndefined();
    expect(after.ignoredAt).toBe(before.ignoredAt);
    expect(await db.audit.count()).toBe(auditBefore);
  });

  it('a row edit built from a stale snapshot keeps newer edits to other fields of the document', async () => {
    const stale = (await db.documents.get('b'))!;
    const row = stale.parsedRows![0]!;
    // A newer edit lands first (different row field), then the caller still holding the old snapshot edits.
    await editRow(db, stale, row.id, { symbol: 'ZZZZ' });
    await editRow(db, stale, row.id, { units: '7' });
    const tx = (await db.documents.get('b'))!.parsedRows!.find((r) => r.id === row.id)!;
    expect(tx.symbol).toBe('ZZZZ');
    expect(tx.units).toBe('7');
  });

  it('deleting a row from a stale snapshot fails instead of a silent no-op when the row was removed meanwhile', async () => {
    const stale = (await db.documents.get('b'))!;
    const [first] = stale.parsedRows!;
    await deleteRow(db, stale, first!.id);
    await expect(deleteRow(db, stale, first!.id)).rejects.toThrow(/no longer exists/);
    expect((await db.documents.get('b'))!.parsedRows!.some((r) => r.id === first!.id)).toBe(false);
  });
});
