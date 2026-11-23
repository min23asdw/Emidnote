import { beforeAll, describe, expect, it } from 'vitest';
import { reconcile, type LedgerDoc } from '@/import/reconcile';
import type { InvoiceCancellation } from '@/domain/types';
import type { ParseResult } from '@/parsers/types';
import { dupCopy, dupOriginal, recycledA, recycledB, single } from '../fixtures/cases';
import { parseSpec } from './helpers';

let parsed: Record<string, ParseResult>;
beforeAll(async () => {
  parsed = {
    single: await parseSpec(single),
    dupOriginal: await parseSpec(dupOriginal),
    dupCopy: await parseSpec(dupCopy),
    recycledA: await parseSpec(recycledA),
    recycledB: await parseSpec(recycledB),
  };
});

function doc(id: string, r: ParseResult, extra: Partial<LedgerDoc> = {}): LedgerDoc {
  return {
    id,
    taxInvoiceNo: r.header.taxInvoiceNo,
    importedAt: '2026-10-04T00:00:00.000Z',
    effectiveDate: r.header.effectiveDate,
    issueDate: r.header.issueDate,
    parsedRows: r.rows,
    ...extra,
  };
}

const cancelDuplicate: InvoiceCancellation = {
  id: 'c1',
  emailDate: '2025-07-31T15:09:42.000Z',
  kind: 'CANCEL_DUPLICATE',
  cancelledInvoiceNo: 'DIMEOS20250721000909',
  duplicateOfInvoiceNo: 'DIMEOS20250721000808',
  status: 'UNRESOLVED',
};

const counted = (r: ReturnType<typeof reconcile>) => r.transactions.filter((t) => !t.excludedReason);

describe('reconcile (spec §4.6)', () => {
  it('materialises every row of independent documents', () => {
    const r = reconcile([doc('a', parsed.single!), doc('b', parsed.recycledA!)], []);
    expect(counted(r)).toHaveLength(2);
    expect(r.transactions.every((t) => t.documentId === 'a' || t.documentId === 'b')).toBe(true);
  });

  it('links a regenerated copy (same invoice, same rows, other bytes) silently', () => {
    const r = reconcile(
      [doc('a', parsed.single!), doc('a2', parsed.single!, { importedAt: '2026-10-05T00:00:00Z' })],
      [],
    );
    expect(r.docs.get('a2')).toMatchObject({ role: 'REGENERATED', supersededBy: 'a', issues: [] });
    expect(counted(r)).toHaveLength(1);
  });

  it('lets the newest e-mailed copy win a real revision', () => {
    const changed = {
      ...parsed.single!,
      rows: parsed.single!.rows.map((x) => ({ ...x, total: { ...x.total, thb: '1.00' } })),
    };
    const r = reconcile(
      [
        doc('old', parsed.single!, { emailDate: '2025-06-02T03:00:00Z' }),
        doc('new', changed, { emailDate: '2025-06-02T04:10:00Z' }),
      ],
      [],
    );
    expect(r.docs.get('old')).toMatchObject({ role: 'SUPERSEDED', supersededBy: 'new' });
    expect(r.docs.get('new')!.role).toBe('PRIMARY');
    expect(r.transactions.map((t) => t.documentId)).toEqual(['new']);
  });

  it('asks the user when a revision has no e-mail date', () => {
    const changed = { ...parsed.single!, rows: parsed.single!.rows.map((x) => ({ ...x, units: '9.0000000' })) };
    const r = reconcile([doc('a', parsed.single!), doc('b', changed, { importedAt: '2026-10-05T00:00:00Z' })], []);
    expect(r.docs.get('b')!.role).toBe('REVISION_PENDING');
    expect(r.docs.get('b')!.issues[0]!.rule).toBe('V7');
    expect(counted(r)).toHaveLength(1);
  });

  it('holds cross-invoice duplicates for review without a cancellation (V9) and does not count them twice', () => {
    const r = reconcile(
      [doc('orig', parsed.dupOriginal!), doc('copy', parsed.dupCopy!, { importedAt: '2026-10-05T00:00:00Z' })],
      [],
    );
    expect(r.docs.get('copy')).toMatchObject({ suspectedDuplicateOf: 'orig' });
    expect(r.docs.get('copy')!.issues.map((i) => i.rule)).toEqual(['V9']);
    expect(counted(r)).toHaveLength(2);
    expect(r.transactions.filter((t) => t.excludedReason === 'SUSPECTED_DUPLICATE')).toHaveLength(2);
  });

  it('keeps both when the user says they are not duplicates', () => {
    const r = reconcile(
      [doc('orig', parsed.dupOriginal!), doc('copy', parsed.dupCopy!, { duplicateResolution: 'KEEP_BOTH' })],
      [],
    );
    expect(counted(r)).toHaveLength(4);
  });

  it('voids the cancelled invoice from a CANCEL_DUPLICATE notice, in either import order (V10)', () => {
    for (const docs of [
      [doc('orig', parsed.dupOriginal!), doc('copy', parsed.dupCopy!)],
      [doc('copy', parsed.dupCopy!), doc('orig', parsed.dupOriginal!)],
    ]) {
      const r = reconcile(docs, [cancelDuplicate]);
      expect(r.docs.get('copy')!.voidedBy).toBe('c1');
      expect(r.docs.get('orig')!.voidedBy).toBeUndefined();
      expect(r.docs.get('copy')!.suspectedDuplicateOf).toBeUndefined();
      expect(r.cancellations[0]).toMatchObject({ status: 'RESOLVED', resolvedDocumentId: 'copy' });
      expect(counted(r)).toHaveLength(2);
      expect(r.transactions.filter((t) => t.excludedReason === 'VOIDED')).toHaveLength(2);
    }
  });

  it('keeps a notice UNRESOLVED until its target arrives', () => {
    const before = reconcile([doc('orig', parsed.dupOriginal!)], [cancelDuplicate]);
    expect(before.cancellations[0]!.status).toBe('UNRESOLVED');
    const after = reconcile([doc('orig', parsed.dupOriginal!), doc('copy', parsed.dupCopy!)], before.cancellations);
    expect(after.cancellations[0]!.status).toBe('RESOLVED');
  });

  describe('REISSUED notice (no invoice number, only dates)', () => {
    // Fixtures: both invoices have effective date 2025-07-18. The cancelled one was e-mailed on 21 Jul (Bangkok).
    const notice: InvoiceCancellation = {
      id: 'c2',
      emailDate: '2025-07-26T11:11:51.000Z',
      kind: 'REISSUED',
      cancelledRef: { sentDate: '2025-07-21', effectiveDate: '2025-07-18' },
      replacementRef: { sentDate: '2025-07-25', issueDate: '2025-07-24' },
      status: 'UNRESOLVED',
    };
    const replacement = () => ({
      ...parsed.dupOriginal!,
      header: { ...parsed.dupOriginal!.header, issueDate: '2025-07-24' },
    });

    it('matches by the Bangkok date of the e-mail and the effective date', () => {
      const r = reconcile(
        [
          // 2025-07-20T18:30Z is 21 Jul 01:30 in Bangkok
          doc('cancelled', parsed.dupCopy!, { emailDate: '2025-07-20T18:30:00Z' }),
          doc('replacement', replacement(), { emailDate: '2025-07-25T02:00:00Z' }),
        ],
        [notice],
      );
      expect(r.docs.get('cancelled')!.voidedBy).toBe('c2');
      expect(r.docs.get('replacement')!.voidedBy).toBeUndefined();
      expect(counted(r)).toHaveLength(2);
    });

    it('falls back to "not the replacement issue date" when PDFs came without e-mails', () => {
      const r = reconcile([doc('cancelled', parsed.dupCopy!), doc('replacement', replacement())], [notice]);
      expect(r.docs.get('cancelled')!.voidedBy).toBe('c2');
      expect(r.cancellations[0]!.status).toBe('RESOLVED');
    });

    it('stays UNRESOLVED when the dates match nothing', () => {
      const r = reconcile([doc('x', parsed.single!, { emailDate: '2025-06-02T00:00:00Z' })], [notice]);
      expect(r.cancellations[0]!.status).toBe('UNRESOLVED');
    });
  });

  it('never keys on orderId alone: a recycled Order ID on another date is a different trade', () => {
    const r = reconcile([doc('a', parsed.recycledA!), doc('b', parsed.recycledB!)], []);
    expect(r.transactions[0]!.orderId).toBe(r.transactions[1]!.orderId);
    expect(counted(r)).toHaveLength(2);
    expect([...r.docs.values()].flatMap((o) => o.issues)).toEqual([]);
  });

  it('drops an identical repeated row inside one invoice; a second fill of the order gets a suffixed key (P3)', () => {
    const base = parsed.single!;
    const same = { ...base, rows: [...base.rows, { ...base.rows[0]!, id: 'other-line' }] };
    expect(counted(reconcile([doc('a', same)], []))).toHaveLength(1);
    const fill = { ...base, rows: [...base.rows, { ...base.rows[0]!, id: 'other-line', units: '1.0000000' }] };
    const r = reconcile([doc('a', fill)], []);
    expect(r.docs.get('a')!.issues).toEqual([]);
    expect(counted(r)).toHaveLength(2);
    const key = base.rows[0]!.dedupeKey;
    expect(r.transactions.map((t) => t.dedupeKey)).toEqual([key, `${key}|2`]);
    // deterministic: same input, same keys
    expect(reconcile([doc('a', fill)], []).transactions.map((t) => t.dedupeKey)).toEqual([key, `${key}|2`]);
  });

  it('applies a manual cancellation match to a document without a tax invoice number (E6)', () => {
    const noInv = doc('n', parsed.single!, { taxInvoiceNo: undefined });
    const notice: InvoiceCancellation = {
      id: 'cm',
      emailDate: '2025-07-31T00:00:00Z',
      kind: 'UNKNOWN',
      status: 'UNRESOLVED',
      manualDocumentId: 'n',
    };
    const r = reconcile([noInv], [notice]);
    expect(r.cancellations[0]).toMatchObject({ status: 'RESOLVED', resolvedDocumentId: 'n' });
    expect(r.docs.get('n')!.voidedBy).toBe('cm');
    expect(counted(r)).toHaveLength(0);
  });
});
