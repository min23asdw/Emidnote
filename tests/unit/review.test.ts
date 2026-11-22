import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type EmidDB } from '@/db/dexie';
import { reconcileLedger, saveCancellations, saveDocument, toFailedDocument, toSourceDocument } from '@/db/repository';
import { parseDocument } from '@/parsers';
import type { InvoiceCancellation } from '@/domain/types';
import { buildReviewItems, countBySeverity, issueKeysOf, type ReviewItem } from '@/review/items';
import {
  acknowledge,
  addRow,
  chooseRevision,
  dismissNotice,
  editRow,
  ignoreFile,
  keepBoth,
  matchNotice,
  undo,
  unmatchNotice,
  voidDocument,
} from '@/review/actions';
import { brokenTotal, dupCopy, dupOriginal, regenerated, revisedSingle, single } from '../fixtures/cases';
import type { NoteSpec } from '../fixtures/dimeFixture';
import { pagesOf } from './helpers';

let db: EmidDB;
let n = 0;
let clock = 0;
beforeEach(() => {
  db = openDb(`review-${n++}`);
});
afterEach(async () => {
  await db.delete();
});

async function store(spec: NoteSpec, id: string, extra: { emailDate?: string; fileName?: string } = {}) {
  const outcome = parseDocument(await pagesOf(spec));
  await saveDocument(
    db,
    toSourceDocument(id, true, outcome, {
      fileName: extra.fileName ?? `Dime_offshore_confirmationNote_${spec.taxInvoiceNo}.pdf`,
      fileSize: 1,
      importBatchId: 'b',
      importedAt: new Date(Date.UTC(2026, 9, 4) + 1000 * clock++).toISOString(),
      ...(extra.emailDate ? { emailDate: extra.emailDate } : {}),
    }),
  );
}

async function items(): Promise<ReviewItem[]> {
  await reconcileLedger(db);
  const [docs, transactions, cancellations] = await Promise.all([
    db.documents.toArray(),
    db.transactions.toArray(),
    db.cancellations.toArray(),
  ]);
  return buildReviewItems({ docs, transactions, cancellations });
}
const kinds = (xs: ReviewItem[]) => xs.map((i) => `${i.kind}:${i.variant}:${i.severity}`);
const counted = async () => (await db.transactions.toArray()).filter((t) => !t.excludedReason).length;

const revised = revisedSingle;

describe('buildReviewItems (spec §10.3.5)', () => {
  it('A: two invoices with the same trades need a decision, and say what is not counted', async () => {
    await store(dupOriginal, 'orig');
    await store(dupCopy, 'copy');
    const [a, ...rest] = await items();
    expect(rest).toEqual([]);
    expect(a).toMatchObject({ kind: 'A', variant: 'OPEN', severity: 'decide', docIds: ['orig', 'copy'] });
    expect(a!.effect.rows).toBe(2);
    expect(Number(a!.effect.thb)).toBeGreaterThan(0);
  });

  it('B: a matched notice is information only and names both files', async () => {
    await store(dupOriginal, 'orig');
    await store(dupCopy, 'copy');
    const notice: InvoiceCancellation = {
      id: 'c1',
      emailDate: '2025-07-31T15:09:42.000Z',
      kind: 'CANCEL_DUPLICATE',
      cancelledInvoiceNo: dupCopy.taxInvoiceNo,
      duplicateOfInvoiceNo: dupOriginal.taxInvoiceNo,
      status: 'UNRESOLVED',
    };
    await saveCancellations(db, [notice]);
    const all = await items();
    expect(kinds(all)).toEqual(['B:CANCEL_DUPLICATE:info']);
    expect(all[0]).toMatchObject({ docIds: ['orig', 'copy'], cancellationId: 'c1', effect: { rows: 2 } });
    expect(countBySeverity(all).decide).toBe(0);
  });

  it('C: an unmatched notice lists candidate files; matching by hand resolves it; dismiss hides it', async () => {
    await store(dupOriginal, 'orig');
    const notice: InvoiceCancellation = {
      id: 'c2',
      emailDate: '2025-07-26T00:00:00Z',
      kind: 'REISSUED',
      cancelledRef: { sentDate: '2025-07-21', effectiveDate: '2025-07-18' },
      replacementRef: { sentDate: '2025-07-25', issueDate: '2025-07-24' },
      status: 'UNRESOLVED',
    };
    await saveCancellations(db, [notice]);
    let all = await items();
    expect(all[0]).toMatchObject({ kind: 'C', severity: 'decide', docIds: ['orig'] });

    const e = await matchNotice(db, 'c2', 'orig');
    all = await items();
    expect(kinds(all)).toEqual(['B:REISSUED:info']);
    expect(await counted()).toBe(0);

    await undo(db, e.id);
    await dismissNotice(db, 'c2');
    all = await items();
    expect(kinds(all)).toEqual(['C:DISMISSED:info']);
  });

  it('D and E: re-sent copies are information; an undated revision needs a choice', async () => {
    await store(single, 'a');
    await store(regenerated, 'a-copy');
    await store(revised, 'a-rev');
    const all = await items();
    expect(kinds(all).sort()).toEqual(['D:OPEN:info', 'E:PENDING:decide']);
    const e = all.find((i) => i.kind === 'E')!;
    expect(e.docIds).toEqual(['a', 'a-rev']);

    await chooseRevision(db, 'a-rev', ['a', 'a-copy', 'a-rev']);
    const after = await items();
    expect(kinds(after).sort()).toEqual(['E:SUPERSEDED:info', 'E:SUPERSEDED:info']);
    expect((await db.transactions.toArray()).map((t) => t.unitPrice)).toEqual(['200.11']);
  });

  it('F: a row whose total does not add up; editing fixes it and re-runs validation', async () => {
    await store(brokenTotal, 'b');
    let all = await items();
    expect(kinds(all)).toEqual(['F:OPEN:decide']);
    const doc = (await db.documents.get('b'))!;
    const row = doc.parsedRows![0]!;
    const fixed = (Number(row.total.thb) - 0.1).toFixed(2);
    const e = await editRow(db, doc, row.id, { total: { ...row.total, thb: fixed } });
    all = await items();
    // V2 is gone; the summary page (which agreed with the misprint) now differs by 0.10, so V3 asks for a look.
    expect(kinds(all)).toEqual(['G:OPEN:decide']);
    const tx = (await db.transactions.toArray())[0]!;
    expect(tx).toMatchObject({ manualOverride: true, total: { thb: fixed } });

    // The original value is in the audit log, and undo brings the issue back.
    expect(JSON.stringify(e.before)).toContain(row.total.thb!);
    await undo(db, e.id);
    expect(kinds(await items())).toEqual(['F:OPEN:decide']);
  });

  it('F: "the document is right" acknowledges the issue, and the acknowledgement survives re-runs', async () => {
    await store(brokenTotal, 'b');
    const [f] = await items();
    await acknowledge(db, (await db.documents.get('b'))!, issueKeysOf(f!));
    expect(kinds(await items())).toEqual(['F:OPEN:info']);
    expect(kinds(await items())).toEqual(['F:OPEN:info']);
    expect((await db.documents.get('b'))!.status).toBe('OK');
  });

  it('G/I: adding a missing row', async () => {
    await store(single, 'a');
    const doc = (await db.documents.get('a'))!;
    await addRow(db, doc, {
      orderId: '999999',
      type: 'BUY',
      symbol: 'KO',
      settlementDate: '2025-06-02',
      units: '1',
      unitPrice: '70.00',
      gross: { ccy: '70.00', thb: '2298.80' },
      feeInclVat: { ccy: '0.00', thb: '0.00' },
      total: { ccy: '70.00', thb: '2298.80' },
    });
    expect(await counted()).toBe(2);
    // Total Buy on the note no longer matches: V3 asks the user to look (G).
    expect(kinds(await items())).toEqual(['G:OPEN:decide']);
  });

  it('A: voiding one invoice by hand, keeping both, and undo', async () => {
    await store(dupOriginal, 'orig');
    await store(dupCopy, 'copy');
    const e = await voidDocument(db, 'copy', 'orig');
    let all = await items();
    expect(kinds(all)).toEqual(['A:MANUAL_VOID:info']);
    expect(all[0]!.docIds).toEqual(['orig', 'copy']);
    expect(await counted()).toBe(2);
    expect((await db.documents.get('copy'))!.voidedBy).toBe(`manual:${e.id}`);

    // "Use the other one": void orig instead; copy's rows now count.
    await undo(db, e.id);
    await voidDocument(db, 'orig', 'copy');
    expect(await counted()).toBe(2);
    expect(
      (await db.transactions.toArray()).filter((t) => !t.excludedReason).every((t) => t.documentId === 'copy'),
    ).toBe(true);

    const open = (await db.audit.toArray()).find((x) => x.action === 'VOID_MANUAL' && !x.undoneAt)!;
    await undo(db, open.id);
    await keepBoth(db, 'copy');
    all = await items();
    expect(kinds(all)).toEqual(['A:KEEP_BOTH:info']);
    expect(await counted()).toBe(4);
    expect(await db.audit.count()).toBe(5); // 2 voids, 2 undos, 1 keep-both
  });

  it('A: one decision voids or keeps several copies, and one undo brings them all back', async () => {
    await store(dupOriginal, 'orig');
    await store(dupCopy, 'copy');
    const e = await voidDocument(db, ['copy', 'orig'], undefined);
    expect((await db.documents.get('copy'))!.voidedBy).toBe(`manual:${e.id}`);
    expect((await db.documents.get('orig'))!.voidedBy).toBe(`manual:${e.id}`);
    expect(await counted()).toBe(0);
    await undo(db, e.id);
    expect(await counted()).toBe(2);
    await keepBoth(db, ['copy', 'orig']);
    expect(await counted()).toBe(4);
    expect(await db.audit.count()).toBe(3);
  });

  it('B: "this match is wrong" un-matches and never re-matches that file', async () => {
    await store(dupOriginal, 'orig');
    await store(dupCopy, 'copy');
    const notice: InvoiceCancellation = {
      id: 'c1',
      emailDate: '2025-07-31T00:00:00Z',
      kind: 'CANCEL_DUPLICATE',
      cancelledInvoiceNo: dupCopy.taxInvoiceNo,
      status: 'UNRESOLVED',
    };
    await saveCancellations(db, [notice]);
    await items();
    await unmatchNotice(db, (await db.cancellations.get('c1'))!, 'copy');
    const all = await items();
    expect(kinds(all).sort()).toEqual(['A:OPEN:decide', 'C:OPEN:decide']);
    expect(all.find((i) => i.kind === 'C')!.docIds).toEqual([]);
  });

  it('J and K: unsupported, ignored and failed files', async () => {
    await saveDocument(
      db,
      toSourceDocument(
        'x',
        false,
        { kind: 'unknown', pageCount: 1 },
        { fileName: 'flyer.pdf', fileSize: 1, importBatchId: 'b', importedAt: '2026-01-01' },
      ),
    );
    await saveDocument(
      db,
      toFailedDocument('f', 'PASSWORD', {
        fileName: 'other.pdf',
        fileSize: 1,
        importBatchId: 'b',
        importedAt: '2026-01-02',
      }),
    );
    expect(kinds(await items()).sort()).toEqual(['J:NOT_DIME:info', 'K:PASSWORD:check']);
    await ignoreFile(db, 'f');
    expect(kinds(await items()).sort()).toEqual(['J:IGNORED:info', 'J:NOT_DIME:info']);
  });

  it('a failed file is replaced when a retry succeeds, keeping its e-mail origin', async () => {
    await saveDocument(
      db,
      toFailedDocument('s', 'PASSWORD', {
        fileName: 'n.pdf',
        fileSize: 1,
        importBatchId: 'b',
        importedAt: '2026-01-02',
        emailDate: '2025-06-02T00:00:00Z',
      }),
    );
    const outcome = parseDocument(await pagesOf(single));
    expect(
      await saveDocument(
        db,
        toSourceDocument('s', true, outcome, {
          fileName: 'n.pdf',
          fileSize: 1,
          importBatchId: 'c',
          importedAt: '2026-01-03',
        }),
      ),
    ).toBe('saved');
    const doc = (await db.documents.get('s'))!;
    expect(doc).toMatchObject({ parseStatus: 'parsed', emailDate: '2025-06-02T00:00:00Z' });
    expect(doc.failReason).toBeUndefined();
  });
});
