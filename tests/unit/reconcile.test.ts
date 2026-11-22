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

  it('drops an identical repeated order inside one invoice, flags a conflicting one (V7)', () => {
    const base = parsed.single!;
    const same = { ...base, rows: [...base.rows, { ...base.rows[0]!, id: 'other-line' }] };
    expect(counted(reconcile([doc('a', same)], []))).toHaveLength(1);
    const conflict = { ...base, rows: [...base.rows, { ...base.rows[0]!, id: 'other-line', units: '1.0000000' }] };
    const r = reconcile([doc('a', conflict)], []);
    expect(r.docs.get('a')!.issues.map((i) => i.rule)).toEqual(['V7']);
  });
});

describe('reconcile: spreadsheet imports next to Dime documents', () => {
  // A sheet has no invoice number or issue date, and was imported before the PDFs (the real case behind 319 items).
  const sheet = (id: string, r: ParseResult, extra: Partial<LedgerDoc> = {}): LedgerDoc => ({
    id,
    importedAt: '2026-10-01T00:00:00.000Z',
    parsedRows: r.rows.map((x, i) => ({ ...x, id: `${id}-${i}`, dedupeKey: `spreadsheet|${id}|${i}` })),
    fromSheet: true,
    ...extra,
  });

  it('lets the Dime document win silently: the sheet rows it covers are not counted and nothing waits for Review', () => {
    const r = reconcile([sheet('s', parsed.dupOriginal!), doc('pdf', parsed.dupOriginal!)], []);
    expect(r.docs.get('pdf')).toMatchObject({ issues: [] });
    expect(r.docs.get('pdf')!.suspectedDuplicateOf).toBeUndefined();
    expect(r.docs.get('s')!.suspectedDuplicateOf).toBeUndefined();
    expect(counted(r).every((t) => t.documentId === 'pdf')).toBe(true);
    expect(r.transactions.filter((t) => t.documentId === 's').map((t) => t.excludedReason)).toEqual(
      parsed.dupOriginal!.rows.map(() => 'IN_DIME_DOC'),
    );
  });

  it('still counts sheet rows no Dime document has', () => {
    const r = reconcile([sheet('s', parsed.dupOriginal!), doc('pdf', parsed.single!)], []);
    expect(counted(r)).toHaveLength(parsed.dupOriginal!.rows.length + parsed.single!.rows.length);
  });

  it('counts the sheet rows again once the Dime document is voided', () => {
    const r = reconcile([sheet('s', parsed.dupOriginal!), doc('pdf', parsed.dupOriginal!, { manualVoid: 'x' })], []);
    expect(counted(r).every((t) => t.documentId === 's')).toBe(true);
    expect(counted(r)).toHaveLength(parsed.dupOriginal!.rows.length);
  });

  it('honours "keep both" set on the sheet', () => {
    const r = reconcile(
      [sheet('s', parsed.dupOriginal!, { duplicateResolution: 'KEEP_BOTH' }), doc('pdf', parsed.dupOriginal!)],
      [],
    );
    expect(counted(r)).toHaveLength(parsed.dupOriginal!.rows.length * 2);
  });
});

describe('reconcile: trade keys written differently', () => {
  it('sees a spreadsheet row with `1|180` as the Dime row `1.0000000|180.00`', () => {
    const r0 = parsed.single!.rows[0]!;
    const [o, d, ty, sy, u, g] = r0.tradeKey.split('|');
    const plain = (x: string) => String(Number(x));
    const sheetRow = {
      ...r0,
      id: 's-0',
      dedupeKey: 'spreadsheet|s|0',
      tradeKey: [o, d, ty, sy, plain(u!), plain(g!)].join('|'),
    };
    expect(sheetRow.tradeKey).not.toBe(r0.tradeKey);
    const r = reconcile(
      [
        { id: 's', importedAt: '2026-10-01T00:00:00.000Z', parsedRows: [sheetRow], fromSheet: true },
        doc('pdf', parsed.single!),
      ],
      [],
    );
    expect(r.transactions.find((t) => t.documentId === 's')!.excludedReason).toBe('IN_DIME_DOC');
  });
});
