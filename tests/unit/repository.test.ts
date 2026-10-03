import { afterEach, describe, expect, it } from 'vitest';
import { openDb, SCHEMA_V1, type EmidDB } from '@/db/dexie';
import {
  docKeyFromFileName,
  knownDocumentIds,
  reconcileLedger,
  saveCancellations,
  saveDocument,
  toSourceDocument,
} from '@/db/repository';
import { parseDocument } from '@/parsers';
import type { InvoiceCancellation } from '@/domain/types';
import { dupCopy, dupOriginal, regenerated, single } from '../fixtures/cases';
import type { NoteSpec } from '../fixtures/dimeFixture';
import { pagesOf } from './helpers';

let db: EmidDB;
let n = 0;
let clock = 0;
afterEach(async () => {
  await db?.delete();
});
const fresh = () => {
  db = openDb(`test-${n++}`);
  return db;
};

async function store(spec: NoteSpec, id: string, extra: { emailDate?: string } = {}) {
  const outcome = parseDocument(await pagesOf(spec));
  const doc = toSourceDocument(id, true, outcome, {
    fileName: `Dime_offshore_confirmationNote_${spec.taxInvoiceNo}.pdf`,
    fileSize: 1,
    importBatchId: 'batch-1',
    importedAt: new Date(Date.UTC(2026, 9, 4) + 1000 * clock++).toISOString(), // import order = call order
    ...extra,
  });
  return saveDocument(db, doc);
}

describe('Dexie schema (spec §3)', () => {
  it('opens schema v1 with every table', async () => {
    fresh();
    await db.open();
    expect(db.verno).toBe(1);
    expect(db.tables.map((t) => t.name).sort()).toEqual(Object.keys(SCHEMA_V1).sort());
    expect(db.transactions.schema.indexes.find((i) => i.name === 'dedupeKey')?.unique).toBe(true);
  });
});

describe('repository', () => {
  it('derives a provisional docKey from Dime file names', () => {
    expect(docKeyFromFileName('Dime_offshore_confirmationNote_DIMEOS20260623012246.pdf')).toBe('DIMEOS20260623012246');
    expect(docKeyFromFileName('Dime_offshore_confirmationNote_9800_27082024102057.pdf')).toBe('9800_27082024102057');
    expect(docKeyFromFileName('Dime_th_stock_confirmationNote_DIMETH2025032100001308.pdf')).toBe(
      'DIMETH2025032100001308',
    );
    expect(docKeyFromFileName('Dime_offshore_confirmationNote_DIMEOS20250604000999_20250604_195623.pdf')).toBe(
      'DIMEOS20250604000999',
    );
    expect(docKeyFromFileName('other.pdf')).toBe('other.pdf');
  });

  it('stores parsed documents, skips byte duplicates and lists known ids', async () => {
    fresh();
    expect(await store(single, 'sha-a')).toBe('saved');
    expect(await store(single, 'sha-a')).toBe('duplicate');
    expect([...(await knownDocumentIds(db))]).toEqual(['sha-a']);
    const doc = await db.documents.get('sha-a');
    expect(doc).toMatchObject({
      docKey: single.taxInvoiceNo,
      parseStatus: 'parsed',
      status: 'OK',
      docType: 'OFFSHORE_CONFIRMATION_NOTE',
    });
  });

  it('reconciles into the transaction table: regenerated copies, cancellations, idempotent re-runs', async () => {
    fresh();
    await store(single, 'a');
    await store(regenerated, 'a-copy');
    await store(dupOriginal, 'orig');
    await store(dupCopy, 'copy');

    // Without the notice the copy waits for review (V9) and is not counted twice.
    let r = await reconcileLedger(db);
    expect(r).toEqual({ counted: 3, excluded: 2 });
    expect((await db.documents.get('copy'))!.parseStatus).toBe('needs_review');
    expect((await db.documents.get('a-copy'))!.status).toBe('DUPLICATE');

    const notice: InvoiceCancellation = {
      id: 'c1',
      emailDate: '2025-07-31T00:00:00Z',
      kind: 'CANCEL_DUPLICATE',
      cancelledInvoiceNo: dupCopy.taxInvoiceNo,
      status: 'UNRESOLVED',
    };
    expect(await saveCancellations(db, [notice])).toBe(1);
    expect(await saveCancellations(db, [notice])).toBe(0);
    expect(
      await saveCancellations(db, [
        { ...notice, id: 'c9' },
        { ...notice, id: 'c9' },
      ]),
    ).toBe(1); // same Message-ID twice
    await db.cancellations.delete('c9');
    r = await reconcileLedger(db);
    expect(r).toEqual({ counted: 3, excluded: 2 });
    const copy = (await db.documents.get('copy'))!;
    expect(copy.voidedBy).toBe('c1');
    expect(copy.suspectedDuplicateOf).toBeUndefined();
    expect(copy.validation.issues.map((i) => i.rule)).toEqual(['V10']);
    expect((await db.cancellations.get('c1'))!.status).toBe('RESOLVED');
    expect(
      (await db.transactions.where('documentId').equals('copy').toArray()).every((t) => t.excludedReason === 'VOIDED'),
    ).toBe(true);

    expect(await reconcileLedger(db)).toEqual(r);
    expect(await db.transactions.count()).toBe(5);
  });

  it('keeps manual edits when the ledger is recomputed', async () => {
    fresh();
    await store(single, 'a');
    await reconcileLedger(db);
    const [tx] = await db.transactions.toArray();
    await db.transactions.update(tx!.id, { manualOverride: true, userNote: 'checked' });
    await reconcileLedger(db);
    expect((await db.transactions.get(tx!.id))!.userNote).toBe('checked');
  });
});
