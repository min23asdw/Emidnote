import { afterEach, describe, expect, it } from 'vitest';
import { openDb, type EmidDB } from '@/db/dexie';
import { reconcileLedger, saveDocument, toSourceDocument } from '@/db/repository';
import { parseDocument } from '@/parsers';
import { deleteRow, editRow } from '@/review/actions';
import { single } from '../fixtures/cases';
import { pagesOf } from './helpers';

let db: EmidDB;
let n = 0;
afterEach(async () => {
  await db?.delete();
});

async function storeSingle() {
  db = openDb(`qa-review-${n++}`);
  const outcome = parseDocument(await pagesOf(single));
  await saveDocument(
    db,
    toSourceDocument('a', true, outcome, {
      fileName: 'Dime_offshore_confirmationNote_x.pdf',
      fileSize: 1,
      importBatchId: 'b',
      importedAt: new Date(Date.UTC(2026, 9, 4)).toISOString(),
    }),
  );
  await reconcileLedger(db);
}

describe('P3 suffix keys swap (QA review 1)', () => {
  it('swapping two fills of one order does not hit the unique dedupeKey index', async () => {
    await storeSingle();
    const doc = (await db.documents.get('a'))!;
    const first = doc.parsedRows![0]!;
    const second = { ...first, id: 'fill-2', units: '1.2345678' };
    await db.documents.update('a', { parsedRows: [first, second] });
    await reconcileLedger(db);
    const key = (id: string) => db.transactions.get(id).then((t) => t?.dedupeKey);
    const k = await key(first.id);
    expect(await key('fill-2')).toBe(`${k}|2`);

    await db.documents.update('a', { parsedRows: [second, first] });
    await reconcileLedger(db);
    expect(await key('fill-2')).toBe(k);
    expect(await key(first.id)).toBe(`${k}|2`);
  });
});

describe('row actions on a row that is gone (QA review 4)', () => {
  it('editRow throws and writes no audit entry', async () => {
    await storeSingle();
    const doc = (await db.documents.get('a'))!;
    const before = await db.audit.count();
    await expect(editRow(db, doc, 'missing-row', { units: '1' })).rejects.toThrow(/no longer exists|not found/i);
    expect(await db.audit.count()).toBe(before);
  });
  it('deleteRow throws and writes no audit entry', async () => {
    await storeSingle();
    const doc = (await db.documents.get('a'))!;
    const before = await db.audit.count();
    await expect(deleteRow(db, doc, 'missing-row')).rejects.toThrow(/no longer exists|not found/i);
    expect(await db.audit.count()).toBe(before);
  });
});
