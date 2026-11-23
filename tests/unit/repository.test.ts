import { afterEach, describe, expect, it } from 'vitest';
import Dexie from 'dexie';
import { openDb, SCHEMA_V1, SCHEMA_V3, type EmidDB } from '@/db/dexie';
import {
  docKeyFromFileName,
  knownDocumentIds,
  reconcileLedger,
  saveCancellations,
  saveDocument,
  toFailedDocument,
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
  it('opens schema v3 with every table', async () => {
    fresh();
    await db.open();
    expect(db.verno).toBe(3);
    expect(db.tables.map((t) => t.name).sort()).toEqual(Object.keys(SCHEMA_V3).sort());
    expect(db.transactions.schema.indexes.find((i) => i.name === 'dedupeKey')?.unique).toBe(true);
  });

  it('upgrades a v1 database without losing data (M2 migration)', async () => {
    const name = `test-migrate-${n++}`;
    const v1 = new Dexie(name);
    v1.version(1).stores(SCHEMA_V1);
    await v1.open();
    await v1.table('kv').put({ key: 'x', value: 1 });
    await v1.table('cancellations').put({ id: 'c1', emailDate: '', kind: 'UNKNOWN', status: 'UNRESOLVED' });
    v1.close();
    db = openDb(name);
    await db.open();
    expect(db.verno).toBe(3);
    expect(await db.kv.get('x')).toEqual({ key: 'x', value: 1 });
    expect(await db.cancellations.count()).toBe(1);
    expect((await db.kv.get('migration.v2'))?.value).toBeTypeOf('string');
    expect(await db.audit.count()).toBe(0);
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

  it('keeps Review decisions when a failed file is read again (E3)', async () => {
    fresh();
    const meta = { fileName: 'Dime_offshore_confirmationNote_DIMEOS1.pdf', fileSize: 1, importBatchId: 'b', importedAt: 't0' };
    await saveDocument(db, toFailedDocument('f1', 'PASSWORD', meta));
    const failed = (await db.documents.get('f1'))!;
    await db.documents.put({
      ...failed,
      ignoredAt: '2026-11-01T00:00:00Z',
      preferredRevision: true,
      duplicateResolution: 'KEEP_BOTH',
      manualVoid: { auditId: 'a1', at: 't' },
    });
    const outcome = parseDocument(await pagesOf(single));
    const retry = toSourceDocument('f1', true, outcome, { ...meta, importedAt: 't1' });
    expect(await saveDocument(db, retry)).toBe('saved');
    const saved = (await db.documents.get('f1'))!;
    expect(saved.parseStatus).not.toBe('failed');
    expect(saved).toMatchObject({
      ignoredAt: '2026-11-01T00:00:00Z',
      preferredRevision: true,
      duplicateResolution: 'KEEP_BOTH',
      manualVoid: { auditId: 'a1', at: 't' },
    });
  });

  it('keeps user-edited and user-added rows when a file is read again (E3)', async () => {
    fresh();
    const meta = { fileName: 'Dime_offshore_confirmationNote_DIMEOS1.pdf', fileSize: 1, importBatchId: 'b', importedAt: 't0' };
    await saveDocument(db, toFailedDocument('f2', 'PASSWORD', meta));
    const outcome = parseDocument(await pagesOf(single));
    const fresh1 = toSourceDocument('f2', true, outcome, meta);
    const [first, ...rest] = fresh1.parsedRows!;
    const edited = { ...first!, units: '99.0000000', manualOverride: true };
    const added = { ...first!, id: 'user-added', manualOverride: true };
    await db.documents.put({ ...(await db.documents.get('f2'))!, parsedRows: [edited, ...rest, added] });
    await saveDocument(db, toSourceDocument('f2', true, outcome, meta));
    const rows = (await db.documents.get('f2'))!.parsedRows!;
    expect(rows.find((r) => r.id === first!.id)!.units).toBe('99.0000000');
    expect(rows.some((r) => r.id === 'user-added')).toBe(true);
    expect(rows.filter((r) => r.id === first!.id)).toHaveLength(1);
  });
});
