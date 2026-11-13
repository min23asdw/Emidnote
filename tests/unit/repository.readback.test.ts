import { afterEach, describe, expect, it } from 'vitest';
import { openDb, type EmidDB } from '@/db/dexie';
import {
  carryAcks,
  isOutdatedStatement,
  knownDocumentIds,
  reconcileLedger,
  saveDocument,
  statusFrom,
  toFailedDocument,
  toSourceDocument,
} from '@/db/repository';
import { parseDocument } from '@/parsers';
import type { SourceDocument, ValidationIssue } from '@/domain/types';
import { selWhtRew, single } from '../fixtures/cases';
import type { NoteSpec } from '../fixtures/dimeFixture';
import { pagesOf, plain } from './helpers';

let db: EmidDB;
let n = 0;
afterEach(async () => {
  await db?.delete();
});
const fresh = () => {
  db = openDb(`readback-${n++}`);
  return db;
};

const meta = (over: Record<string, unknown> = {}) => ({
  fileName: 'Dime_offshore_confirmationNote_DIMEOS20250602000101.pdf',
  fileSize: 123,
  importBatchId: 'b1',
  importedAt: '2026-10-04T00:00:00.000Z',
  ...over,
});
const docOf = async (spec: NoteSpec, id: string, over: Record<string, unknown> = {}): Promise<SourceDocument> =>
  toSourceDocument(id, true, parseDocument(await pagesOf(spec)), meta(over));

describe('what reconcileLedger writes to the transaction table', () => {
  it('stores each parsed row with the values printed on the note, linked to its document', async () => {
    fresh();
    await saveDocument(db, await docOf(selWhtRew, 'doc-1'));
    expect(await reconcileLedger(db)).toEqual({ counted: 3, excluded: 0 });
    const rows = (await db.transactions.where('documentId').equals('doc-1').toArray()).sort((a, b) =>
      a.orderId.localeCompare(b.orderId),
    );
    const expected = [...selWhtRew.rows].sort((a, b) => a.orderId.localeCompare(b.orderId));
    expect(rows.map((r) => [r.orderId, r.type, r.symbol, r.units])).toEqual(
      expected.map((r) => [r.orderId, r.type, r.symbol, plain(r.units)]),
    );
    expect(rows.map((r) => r.gross)).toEqual(expected.map((r) => ({ ccy: plain(r.gross[0]), thb: plain(r.gross[1]) })));
    expect(rows.every((r) => r.excludedReason === undefined)).toBe(true);
    // The by-index reads the app uses return the same rows.
    expect((await db.transactions.where('symbol').equals(expected[0]!.symbol).toArray()).length).toBeGreaterThan(0);
    const byKey = await db.transactions
      .where('dedupeKey')
      .equals(`${selWhtRew.taxInvoiceNo}|${rows[0]!.orderId}`)
      .first();
    expect(byKey?.id).toBe(rows[0]!.id);
  });

  it('removes a transaction whose document is gone, and leaves the others alone', async () => {
    fresh();
    await saveDocument(db, await docOf(single, 'a'));
    await saveDocument(
      db,
      await docOf(selWhtRew, 'b', { fileName: 'Dime_offshore_confirmationNote_DIMEOS20250603000102.pdf' }),
    );
    await reconcileLedger(db);
    const total = await db.transactions.count();
    expect(total).toBe(single.rows.length + selWhtRew.rows.length);
    await db.documents.delete('a');
    expect(await reconcileLedger(db)).toEqual({ counted: selWhtRew.rows.length, excluded: 0 });
    expect(await db.transactions.count()).toBe(selWhtRew.rows.length);
    expect(await db.transactions.where('documentId').equals('a').count()).toBe(0);
  });

  it('an ignored document counts for nothing, and counts again when the mark is removed', async () => {
    fresh();
    await saveDocument(db, await docOf(single, 'a'));
    await reconcileLedger(db);
    await db.documents.update('a', { ignoredAt: '2026-10-05T00:00:00.000Z' });
    expect(await reconcileLedger(db)).toEqual({ counted: 0, excluded: 0 });
    expect(await db.transactions.count()).toBe(0);
    await db.documents.update('a', { ignoredAt: undefined });
    expect(await reconcileLedger(db)).toEqual({ counted: single.rows.length, excluded: 0 });
  });

  it('an edited row in the stored document reaches the transaction table on the next run', async () => {
    fresh();
    await saveDocument(db, await docOf(single, 'a'));
    await reconcileLedger(db);
    const stored = (await db.documents.get('a'))!;
    const edited = stored.parsedRows!.map((r) => ({ ...r, symbol: 'MSFT' }));
    await db.documents.update('a', { parsedRows: edited });
    await reconcileLedger(db);
    const rows = await db.transactions.toArray();
    expect(rows.map((r) => r.symbol)).toEqual(['MSFT']);
  });
});

describe('saveDocument and failed files', () => {
  it('a failed record is replaced by a good retry, which keeps the e-mail origin; a second success is a duplicate', async () => {
    fresh();
    const failed = toFailedDocument(
      'x',
      'PASSWORD',
      meta({ emailDate: '2026-09-01T00:00:00.000Z', emailSubject: 'S', emailMessageId: '<m@x>' }),
    );
    expect(await saveDocument(db, failed)).toBe('saved');
    expect(await knownDocumentIds(db)).toEqual(new Set()); // failed files are re-read when imported again
    expect(await saveDocument(db, await docOf(single, 'x'))).toBe('saved');
    const stored = (await db.documents.get('x'))!;
    expect(stored).toMatchObject({
      parseStatus: 'parsed',
      emailDate: '2026-09-01T00:00:00.000Z',
      emailSubject: 'S',
      emailMessageId: '<m@x>',
      docKey: single.taxInvoiceNo,
    });
    expect(stored.failReason).toBeUndefined();
    expect(await knownDocumentIds(db)).toEqual(new Set(['x']));
    expect(await saveDocument(db, await docOf(single, 'x', { fileSize: 999 }))).toBe('duplicate');
    expect((await db.documents.get('x'))!.fileSize).toBe(123); // the first one stays
  });

  it('a file that fails again keeps its first record', async () => {
    fresh();
    await saveDocument(db, toFailedDocument('x', 'PASSWORD', meta({ importedAt: '2026-10-01T00:00:00.000Z' })));
    expect(
      await saveDocument(db, toFailedDocument('x', 'CORRUPT', meta({ importedAt: '2026-10-09T00:00:00.000Z' }))),
    ).toBe('saved');
    expect(await db.documents.get('x')).toMatchObject({
      failReason: 'PASSWORD',
      importedAt: '2026-10-01T00:00:00.000Z',
    });
    expect(await db.documents.count()).toBe(1);
  });

  it('the retry does not overwrite e-mail details it brings itself', async () => {
    fresh();
    await saveDocument(db, toFailedDocument('x', 'CORRUPT', meta({ emailSubject: 'old' })));
    await saveDocument(db, await docOf(single, 'x', { emailSubject: 'new' }));
    expect((await db.documents.get('x'))!.emailSubject).toBe('new');
  });

  it('a failed record says why, keeps the file name as provisional key and has no rows', () => {
    const f = toFailedDocument('x', 'CORRUPT', meta());
    expect(f).toMatchObject({
      parseStatus: 'failed',
      failReason: 'CORRUPT',
      status: 'ERROR',
      docKey: 'DIMEOS20250602000101',
      encrypted: false,
      pageCount: 0,
    });
    expect(toFailedDocument('x', 'PASSWORD', meta()).encrypted).toBe(true);
    expect(f.parsedRows).toBeUndefined();
  });
});

describe('toSourceDocument', () => {
  it('a document no parser recognises is unsupported with a P0 warning, never parsed', () => {
    const d = toSourceDocument('u', false, { kind: 'unknown', pageCount: 4 }, meta({ fileName: 'holiday.pdf' }));
    expect(d).toMatchObject({
      docType: 'UNKNOWN',
      parseStatus: 'unsupported',
      status: 'WARN',
      pageCount: 4,
      docKey: 'holiday.pdf',
      encrypted: false,
    });
    expect(d.validation.issues).toEqual([{ rule: 'P0', level: 'WARN', message: 'not a recognised Dime document' }]);
    expect(d.parsedRows).toBeUndefined();
  });

  it('a clean note is parsed, OK, keyed by its tax invoice number and carries the row ids and its document id', async () => {
    const d = await docOf(single, 'a', { emailMessageId: '<id@x>' });
    expect(d).toMatchObject({
      parseStatus: 'parsed',
      status: 'OK',
      docKey: single.taxInvoiceNo,
      emailMessageId: '<id@x>',
      effectiveDate: '2025-05-30',
      issueDate: '2025-06-02',
    });
    expect(d.emailDate).toBeUndefined();
    expect(d.parsedRows).toHaveLength(1);
    expect(d.parsedRows![0]!.documentId).toBe('a');
  });

  it('a note with an ERROR finding needs review; the same finding acknowledged does not', async () => {
    const bad = parseDocument(await pagesOf(single));
    if (bad.kind !== 'parsed') throw new Error('expected parsed');
    const issue: ValidationIssue = { rule: 'V2', level: 'ERROR', rowIdx: 0, message: 'x' };
    const withIssue = { ...bad, result: { ...bad.result, issues: [issue] } };
    expect(toSourceDocument('a', true, withIssue, meta())).toMatchObject({
      status: 'ERROR',
      parseStatus: 'needs_review',
    });
    const acked = {
      ...withIssue,
      result: { ...withIssue.result, issues: [{ ...issue, ackAt: '2026-10-05T00:00:00Z' }] },
    };
    expect(toSourceDocument('a', true, acked, meta())).toMatchObject({ status: 'OK', parseStatus: 'parsed' });
  });
});

describe('statusFrom, carryAcks, isOutdatedStatement', () => {
  const err: ValidationIssue = { rule: 'V2', level: 'ERROR', rowIdx: 1, message: 'm' };
  const warn: ValidationIssue = { rule: 'V1', level: 'WARN', rowIdx: 1, message: 'w' };

  it('the worst open issue decides; an acknowledged one is ignored', () => {
    expect(statusFrom([])).toBe('OK');
    expect(statusFrom([warn])).toBe('WARN');
    expect(statusFrom([warn, err])).toBe('ERROR');
    expect(statusFrom([{ ...err, ackAt: 't' }, warn])).toBe('WARN');
    expect(
      statusFrom([
        { ...err, ackAt: 't' },
        { ...warn, ackAt: 't' },
      ]),
    ).toBe('OK');
  });

  it('an acknowledgement carries to the same issue only: same rule, row and message', () => {
    const prev = [{ ...err, ackAt: 'T1' }];
    expect(carryAcks([err], prev)[0]!.ackAt).toBe('T1');
    expect(carryAcks([{ ...err, rowIdx: 2 }], prev)[0]!.ackAt).toBeUndefined();
    expect(carryAcks([{ ...err, message: 'other' }], prev)[0]!.ackAt).toBeUndefined();
    expect(carryAcks([{ ...err, rule: 'V3' }], prev)[0]!.ackAt).toBeUndefined();
    expect(carryAcks([err], [err])[0]!.ackAt).toBeUndefined();
    expect(prev[0]!.ackAt).toBe('T1'); // inputs are not changed
  });

  it('only an old monthly statement, or an old unrecognised one, is outdated', () => {
    const d = (over: Partial<SourceDocument>) =>
      ({ docType: 'OFFSHORE_CONFIRMATION_NOTE', parserVersion: 1, parseStatus: 'parsed', ...over }) as SourceDocument;
    expect(isOutdatedStatement(d({ docType: 'OFFSHORE_MONTHLY_STATEMENT', parserVersion: 0 }))).toBe(true);
    expect(isOutdatedStatement(d({ docType: 'OFFSHORE_CONFIRMATION_NOTE', parserVersion: 0 }))).toBe(false);
    expect(isOutdatedStatement(d({ docType: 'UNKNOWN', parseStatus: 'unsupported', parserVersion: 0 }))).toBe(true);
    expect(isOutdatedStatement(d({ docType: 'UNKNOWN', parseStatus: 'failed', parserVersion: 0 }))).toBe(false);
  });
});
