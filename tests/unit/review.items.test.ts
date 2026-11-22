import { describe, expect, it } from 'vitest';
import { buildReviewItems, countBySeverity, issueKeysOf, type ReviewItem } from '@/review/items';
import type { InvoiceCancellation, SourceDocument, Transaction, ValidationIssue } from '@/domain/types';

/** Pure unit tests of the Review list: hand-built documents, no database, no PDFs. */
let seq = 0;
const doc = (id: string, over: Partial<SourceDocument> = {}): SourceDocument =>
  ({
    id,
    fileName: `${id}.pdf`,
    fileSize: 1,
    docKey: id,
    importedAt: `2026-01-01T00:00:0${seq++ % 10}Z`,
    importBatchId: 'b',
    docType: 'OFFSHORE_CONFIRMATION_NOTE',
    parserId: 'p',
    parserVersion: 1,
    parseStatus: 'parsed',
    encrypted: false,
    pageCount: 1,
    validation: { issues: [] },
    status: 'OK',
    ...over,
  }) as SourceDocument;

const issue = (rule: string, over: Partial<ValidationIssue> = {}): ValidationIssue => ({
  rule,
  level: 'WARN',
  message: `${rule} message`,
  ...over,
});
const withIssues = (id: string, issues: ValidationIssue[], over: Partial<SourceDocument> = {}) =>
  doc(id, { validation: { issues }, ...over });

const row = (documentId: string, thb: string | undefined, excludedReason?: Transaction['excludedReason']) =>
  ({ documentId, total: { ccy: '0', ...(thb !== undefined ? { thb } : {}) }, ...(excludedReason ? { excludedReason } : {}) }) as unknown as Transaction;

const build = (docs: SourceDocument[], transactions: Transaction[] = [], cancellations: InvoiceCancellation[] = []) =>
  buildReviewItems({ docs, transactions, cancellations });
const brief = (xs: ReviewItem[]) => xs.map((i) => `${i.key}|${i.severity}|${i.handled}`);

const notice = (over: Partial<InvoiceCancellation> = {}): InvoiceCancellation => ({
  id: 'c1',
  emailDate: '2026-02-01T00:00:00Z',
  kind: 'CANCEL_DUPLICATE',
  status: 'UNRESOLVED',
  ...over,
});

describe('A: duplicates', () => {
  it('a suspected duplicate: [original, copy], key, V9 issues and the rows that are not counted', () => {
    const v9 = issue('V9');
    const docs = [doc('orig'), withIssues('copy', [v9, issue('V1')], { suspectedDuplicateOf: 'orig' })];
    const txs = [
      row('copy', '100.50', 'SUSPECTED_DUPLICATE'),
      row('copy', '200.25', 'SUSPECTED_DUPLICATE'),
      row('copy', undefined, 'SUSPECTED_DUPLICATE'), // no THB value counts as 0
      row('copy', '999.00', 'VOIDED'), // another reason: not this item's effect
      row('orig', '5.00', 'SUSPECTED_DUPLICATE'), // another document
    ];
    const items = build(docs, txs);
    const a = items.find((i) => i.kind === 'A')!;
    expect(a).toMatchObject({
      key: 'A:OPEN:orig+copy:V9',
      variant: 'OPEN',
      severity: 'decide',
      handled: false,
      docIds: ['orig', 'copy'],
      issues: [v9],
      effect: { rows: 3, thb: '300.75' },
    });
  });

  it('copies of the same original are one item, newest first, with one short key and their effects added up', () => {
    const docs = [
      doc('orig'),
      withIssues('c1', [issue('V9')], { suspectedDuplicateOf: 'orig', issueDate: '2026-01-02' }),
      withIssues('c2', [issue('V9')], { suspectedDuplicateOf: 'orig', issueDate: '2026-01-03' }),
      withIssues('x', [issue('V9')], { suspectedDuplicateOf: 'c1' }),
    ];
    const txs = [row('c1', '1.00', 'SUSPECTED_DUPLICATE'), row('c2', '2.50', 'SUSPECTED_DUPLICATE')];
    const a = build(docs, txs).filter((i) => i.kind === 'A');
    expect(a.map((i) => i.docIds)).toEqual([['orig', 'c2', 'c1'], ['c1', 'x']]);
    expect(a[0]).toMatchObject({ key: 'A:OPEN:orig+many:V9', effect: { rows: 2, thb: '3.50' } });
    expect(a[0]!.issues).toHaveLength(2);
  });

  it('is not raised when the original is not in the list, or the copy is ignored', () => {
    expect(build([withIssues('copy', [], { suspectedDuplicateOf: 'gone' })]).filter((i) => i.kind === 'A')).toEqual([]);
    const ignored = doc('copy', { suspectedDuplicateOf: 'orig', ignoredAt: '2026-01-05' });
    expect(build([doc('orig'), ignored]).filter((i) => i.kind === 'A')).toEqual([]);
  });

  it('manual void: names the kept file first when it exists, is information, and counts the voided rows', () => {
    const voided = doc('copy', { manualVoid: { auditId: 'x', keptDocumentId: 'orig', at: 't' } });
    const items = build([doc('orig'), voided], [row('copy', '10.00', 'VOIDED'), row('copy', '1.00')]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      key: 'A:MANUAL_VOID:orig+copy',
      severity: 'info',
      handled: true,
      docIds: ['orig', 'copy'],
      effect: { rows: 1, thb: '10.00' },
    });
  });

  it('manual void: a kept file that is missing, or none given, leaves only the voided document', () => {
    const gone = doc('c1', { manualVoid: { auditId: 'x', keptDocumentId: 'gone', at: 't' } });
    const none = doc('c2', { manualVoid: { auditId: 'y', at: 't' } });
    expect(build([gone, none]).map((i) => i.docIds).sort()).toEqual([['c1'], ['c2']]);
  });

  it('keep both: information, handled, no effect on the numbers', () => {
    const items = build([doc('d', { duplicateResolution: 'KEEP_BOTH' })], [row('d', '5.00', 'VOIDED')]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      key: 'A:KEEP_BOTH:d',
      severity: 'info',
      handled: true,
      effect: { rows: 0, thb: '0.00' },
    });
  });
});

describe('B and C: cancellation notices', () => {
  it('resolved duplicate notice: [the invoice that counts, the cancelled one], with the voided rows', () => {
    const docs = [
      doc('orig', { taxInvoiceNo: 'INV-1' }),
      doc('copy', { taxInvoiceNo: 'INV-2', voidedBy: 'c1' }),
      doc('noInvoiceNo', { voidedBy: 'c1' }), // files without an invoice number are never matched
    ];
    const c = notice({ status: 'RESOLVED', duplicateOfInvoiceNo: 'INV-1', cancelledInvoiceNo: 'INV-2' });
    const [b] = build(docs, [row('copy', '40.00', 'VOIDED'), row('copy', '2.50', 'VOIDED')], [c]);
    expect(b).toMatchObject({
      key: 'B:CANCEL_DUPLICATE:orig+copy:c1',
      kind: 'B',
      variant: 'CANCEL_DUPLICATE',
      severity: 'info',
      handled: false,
      docIds: ['orig', 'copy'],
      cancellationId: 'c1',
      effect: { rows: 2, thb: '42.50' },
      date: '2026-02-01T00:00:00Z',
    });
  });

  it('resolved re-issue notice finds the replacement by effective date and issue date', () => {
    const docs = [
      doc('old', { taxInvoiceNo: 'A', effectiveDate: '2025-07-18', issueDate: '2025-07-18', voidedBy: 'c1' }),
      doc('near', { taxInvoiceNo: 'D', effectiveDate: '2025-07-18', issueDate: '2025-07-30' }), // same effective date only
      doc('new', { taxInvoiceNo: 'B', effectiveDate: '2025-07-18', issueDate: '2025-07-24' }),
      doc('other', { taxInvoiceNo: 'C', effectiveDate: '2025-07-19', issueDate: '2025-07-24' }),
    ];
    const c = notice({
      kind: 'REISSUED',
      status: 'RESOLVED',
      cancelledRef: { sentDate: '2025-07-21', effectiveDate: '2025-07-18' },
      replacementRef: { sentDate: '2025-07-25', issueDate: '2025-07-24' },
    });
    const [b] = build(docs, [], [c]);
    expect(b).toMatchObject({ key: 'B:REISSUED:new+old:c1', variant: 'REISSUED', docIds: ['new', 'old'] });
  });

  it('resolved: the replacement must itself be live; an ignored or voided candidate is not named', () => {
    const docs = [
      doc('orig', { taxInvoiceNo: 'INV-1', ignoredAt: 't' }),
      doc('copy', { taxInvoiceNo: 'INV-2', voidedBy: 'c1' }),
    ];
    const c = notice({ status: 'RESOLVED', duplicateOfInvoiceNo: 'INV-1' });
    expect(build(docs, [], [c])[0]!.docIds).toEqual(['copy']);
  });

  it('resolved: prefers a PRIMARY cancelled file as the subject', () => {
    const docs = [
      doc('v', { taxInvoiceNo: 'X', voidedBy: 'c1', role: 'REGENERATED' }),
      doc('p', { taxInvoiceNo: 'X', voidedBy: 'c1', role: 'PRIMARY' }),
    ];
    const items = build(docs, [row('p', '3.00', 'VOIDED'), row('v', '9.00', 'VOIDED')], [notice({ status: 'RESOLVED' })]);
    expect(items[0]!.docIds).toEqual(['p']);
    expect(items[0]!.effect).toEqual({ rows: 1, thb: '3.00' });
  });

  it('resolved with nothing cancelled and nothing to point at: no documents, no effect', () => {
    const [b] = build([], [], [notice({ status: 'RESOLVED' })]);
    expect(b).toMatchObject({ docIds: [], effect: { rows: 0, thb: '0.00' }, key: 'B:CANCEL_DUPLICATE:c1' });
  });

  it('unresolved: candidates by invoice number or effective date, minus rejected, ignored, and number-less files', () => {
    const docs = [
      doc('byNo', { taxInvoiceNo: 'INV-9' }),
      doc('byDate', { taxInvoiceNo: 'INV-8', effectiveDate: '2025-07-18' }),
      doc('rejected', { taxInvoiceNo: 'INV-9' }),
      doc('ignored', { taxInvoiceNo: 'INV-9', ignoredAt: 't' }),
      doc('noNumber', { effectiveDate: '2025-07-18' }),
      doc('unrelated', { taxInvoiceNo: 'INV-0', effectiveDate: '2024-01-01' }),
    ];
    const c = notice({
      kind: 'REISSUED',
      cancelledInvoiceNo: 'INV-9',
      cancelledRef: { sentDate: '2025-07-21', effectiveDate: '2025-07-18' },
      rejectedDocumentIds: ['rejected'],
    });
    const items = build(docs, [], [c]).filter((i) => i.kind === 'C');
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      key: 'C:OPEN:byNo+byDate:c1',
      severity: 'decide',
      handled: false,
      docIds: ['byNo', 'byDate'],
    });
  });

  it('unresolved variants: UNKNOWN kind, OPEN, and a dismissed notice (information, handled; dismissal beats UNKNOWN)', () => {
    const items = build(
      [],
      [],
      [
        notice({ id: 'u', kind: 'UNKNOWN' }),
        notice({ id: 'o' }),
        notice({ id: 'd', dismissedAt: '2026-03-01' }),
        notice({ id: 'du', kind: 'UNKNOWN', dismissedAt: '2026-03-01' }),
      ],
    );
    const by = Object.fromEntries(items.map((i) => [i.cancellationId, i]));
    expect(by.u).toMatchObject({ variant: 'UNKNOWN', severity: 'decide', handled: false });
    expect(by.o).toMatchObject({ variant: 'OPEN', severity: 'decide', handled: false });
    expect(by.d).toMatchObject({ variant: 'DISMISSED', severity: 'info', handled: true });
    expect(by.du).toMatchObject({ variant: 'DISMISSED', severity: 'info', handled: true });
  });
});

describe('D and E: re-sent and revised copies', () => {
  it('a regenerated copy and a superseded file are information, newest file first in docIds', () => {
    const docs = [
      doc('main'),
      doc('regen', { role: 'REGENERATED', supersededBy: 'main' }),
      doc('old', { role: 'SUPERSEDED', supersededBy: 'main' }),
    ];
    const items = build(docs);
    expect(brief(items).sort()).toEqual(['D:OPEN:main+regen|info|false', 'E:SUPERSEDED:main+old|info|false']);
  });

  it('are not raised when the replacing file is missing or the file is ignored', () => {
    const docs = [
      doc('r', { role: 'REGENERATED', supersededBy: 'gone' }),
      doc('s', { role: 'SUPERSEDED', supersededBy: 'gone' }),
      doc('i', { role: 'SUPERSEDED', supersededBy: 'r', ignoredAt: 't' }),
    ];
    expect(build(docs).filter((i) => i.kind === 'D' || i.kind === 'E')).toEqual([]);
  });

  it('a pending revision needs a decision: pairs with the primary of the same invoice, carries V7 and its row count', () => {
    const v7 = issue('V7', { level: 'ERROR' });
    const rev = withIssues('rev', [v7, issue('V1')], {
      taxInvoiceNo: 'INV-1',
      role: 'REVISION_PENDING',
      parsedRows: [{}, {}, {}] as Transaction[],
    });
    const docs = [
      doc('other', { taxInvoiceNo: 'INV-2' }),
      doc('rev2', { taxInvoiceNo: 'INV-1', role: 'REVISION_PENDING' }), // not a primary
      doc('prim', { taxInvoiceNo: 'INV-1' }), // role undefined counts as PRIMARY
      rev,
    ];
    const e = build(docs).find((i) => i.docIds[1] === 'rev')!;
    expect(e).toMatchObject({
      severity: 'decide',
      handled: false,
      docIds: ['prim', 'rev'],
      issues: [v7],
      effect: { rows: 3, thb: '0.00' },
    });
  });

  it('a pending revision with no primary lists only itself, and no parsed rows counts 0', () => {
    const [e] = build([doc('rev', { taxInvoiceNo: 'INV-1', role: 'REVISION_PENDING' })]);
    expect(e).toMatchObject({ key: 'E:PENDING:rev', docIds: ['rev'], effect: { rows: 0, thb: '0.00' } });
  });
});

describe('F to I: validation issues of documents that count', () => {
  const one = (rule: string, over: Partial<ValidationIssue> = {}) =>
    build([withIssues('d', [issue(rule, over)])]);

  it.each([
    ['V3', 'G', 'decide'],
    ['V3b', 'G', 'decide'],
    ['V4', 'G', 'check'],
    ['V1', 'H', 'check'],
    ['V5', 'H', 'check'],
    ['V6', 'H', 'check'],
    ['P5', 'H', 'check'],
    ['H1', 'H', 'check'],
    ['V8', 'I', 'decide'],
    ['P1', 'I', 'decide'],
    ['P3', 'I', 'decide'],
    ['P4', 'I', 'decide'],
    ['V7', 'I', 'decide'],
  ])('rule %s becomes %s / %s', (rule, kind, severity) => {
    const [i, ...rest] = one(rule);
    expect(rest).toEqual([]);
    expect(i).toMatchObject({ kind, severity, variant: 'OPEN', handled: false, docIds: ['d'] });
    expect(i!.key).toBe(`${kind}:OPEN:d:${rule}`);
  });

  it('P2 is a check at WARN and unreadable (decide) at ERROR', () => {
    expect(one('P2', { level: 'WARN' })[0]).toMatchObject({ kind: 'H', severity: 'check' });
    expect(one('P2', { level: 'ERROR' })[0]).toMatchObject({ kind: 'I', severity: 'decide' });
  });

  it('rules the Review does not know produce nothing', () => {
    expect(one('V99')).toEqual([]);
    expect(one('V10')).toEqual([]);
  });

  it('an acknowledged issue is handled and drops to information, whatever its usual severity', () => {
    for (const [rule, kind] of [['V3', 'G'], ['V4', 'G'], ['V1', 'H'], ['V8', 'I']] as const) {
      const [i] = one(rule, { ackAt: '2026-01-02' });
      expect(i).toMatchObject({ kind, severity: 'info', handled: true });
    }
  });

  it('H and I carry the row index in the item and the key (including row 0); G does not', () => {
    expect(one('V1', { rowIdx: 0 })[0]).toMatchObject({ rowIdx: 0, key: 'H:OPEN:d:0:V1' });
    expect(one('V8', { rowIdx: 4 })[0]).toMatchObject({ rowIdx: 4, key: 'I:OPEN:d:4:V8' });
    expect(one('V1')[0]).not.toHaveProperty('rowIdx');
    expect(one('V3', { rowIdx: 2 })[0]).not.toHaveProperty('rowIdx');
  });

  it('V2 issues are grouped by row; rows are separate items; the row index is kept', () => {
    const items = build([
      withIssues('d', [
        issue('V2', { rowIdx: 1, message: 'a' }),
        issue('V2', { rowIdx: 2, message: 'b' }),
        issue('V2', { rowIdx: 1, message: 'c' }),
      ]),
    ]);
    expect(items.map((i) => [i.key, i.rowIdx, i.issues.map((x) => x.message)])).toEqual([
      ['F:OPEN:d:1:V2.V2', 1, ['a', 'c']],
      ['F:OPEN:d:2:V2', 2, ['b']],
    ]);
  });

  it('V2 without a row index is one item for the document and has no rowIdx', () => {
    const items = build([withIssues('d', [issue('V2'), issue('V2', { message: 'other' })])]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ key: 'F:OPEN:d:V2.V2' });
    expect(items[0]).not.toHaveProperty('rowIdx');
  });

  it('a V2 item is handled only when every one of its issues is acknowledged', () => {
    const partial = build([withIssues('d', [issue('V2', { rowIdx: 0, ackAt: 't' }), issue('V2', { rowIdx: 0, message: 'x' })])]);
    expect(partial[0]).toMatchObject({ severity: 'decide', handled: false });
    const all = build([withIssues('d', [issue('V2', { rowIdx: 0, ackAt: 't' }), issue('V2', { rowIdx: 0, message: 'x', ackAt: 't' })])]);
    expect(all[0]).toMatchObject({ severity: 'info', handled: true });
  });

  it.each([
    ['ignored', { ignoredAt: 't' }],
    ['failed', { parseStatus: 'failed' as const }],
    ['unsupported', { parseStatus: 'unsupported' as const }],
    ['regenerated copy', { role: 'REGENERATED' as const }],
    ['superseded', { role: 'SUPERSEDED' as const }],
    ['pending revision', { role: 'REVISION_PENDING' as const }],
    ['voided', { voidedBy: 'c1' }],
  ])('issues of a %s document are not listed as F-I items', (_n, over) => {
    const items = build([withIssues('d', [issue('V3'), issue('V1'), issue('V8'), issue('V2', { rowIdx: 0 })], over)]);
    expect(items.filter((i) => 'FGHI'.includes(i.kind))).toEqual([]);
  });

  it('a document that needs review is still live; an explicit PRIMARY role is live too', () => {
    expect(build([withIssues('d', [issue('V3')], { parseStatus: 'needs_review' })])).toHaveLength(1);
    expect(build([withIssues('d', [issue('V3')], { role: 'PRIMARY' })])).toHaveLength(1);
  });
});

describe('J and K: files that are not part of the ledger', () => {
  it('an ignored file is information and handled, and hides its other items', () => {
    const items = build([
      withIssues('i', [issue('V3')], { ignoredAt: 't', parseStatus: 'failed', failReason: 'PASSWORD' }),
    ]);
    expect(brief(items)).toEqual(['J:IGNORED:i|info|true']);
  });

  it('unsupported: NOT_DIME for unknown documents, UNSUPPORTED for a known type', () => {
    const items = build([
      doc('u', { parseStatus: 'unsupported', docType: 'UNKNOWN' }),
      doc('t', { parseStatus: 'unsupported', docType: 'TH_CONFIRMATION_NOTE' }),
    ]);
    expect(brief(items).sort()).toEqual(['J:NOT_DIME:u|info|false', 'J:UNSUPPORTED:t|info|false']);
  });

  it('an unsupported file whose statement or deposit summary was read is in use: nothing to tell', () => {
    const items = build([
      doc('s', { parseStatus: 'unsupported', statement: {} as never }),
      doc('dp', { parseStatus: 'unsupported', deposit: {} as never, docType: 'UNKNOWN' }),
    ]);
    expect(items).toEqual([]);
  });

  it('failed files: PASSWORD only for a password failure; anything else, including no reason, is CORRUPT', () => {
    const items = build([
      doc('p', { parseStatus: 'failed', failReason: 'PASSWORD' }),
      doc('c', { parseStatus: 'failed', failReason: 'CORRUPT' }),
      doc('n', { parseStatus: 'failed' }),
    ]);
    expect(brief(items).sort()).toEqual([
      'K:CORRUPT:c|check|false',
      'K:CORRUPT:n|check|false',
      'K:PASSWORD:p|check|false',
    ]);
  });

  it('a parsed or pending file gives no J/K item; the item date is the import time', () => {
    expect(build([doc('ok'), doc('pend', { parseStatus: 'pending' })])).toEqual([]);
    const [k] = build([doc('f', { parseStatus: 'failed', importedAt: '2026-05-05T05:05:05Z' })]);
    expect(k!.date).toBe('2026-05-05T05:05:05Z');
  });
});

describe('ordering, counting and keys', () => {
  it('sorts decide before check before info, and newest first inside a group', () => {
    const docs = [
      withIssues('g-old', [issue('V3')], { issueDate: '2025-01-01' }),
      withIssues('g-new', [issue('V3')], { issueDate: '2025-03-01' }),
      withIssues('h', [issue('V1')], { issueDate: '2025-02-01' }),
      doc('f', { parseStatus: 'unsupported', docType: 'UNKNOWN', importedAt: '2025-12-31' }),
    ];
    expect(build(docs).map((i) => i.key)).toEqual([
      'G:OPEN:g-new:V3',
      'G:OPEN:g-old:V3',
      'H:OPEN:h:V1',
      'J:NOT_DIME:f',
    ]);
  });

  it('a handled decision item sorts with the information group', () => {
    const docs = [
      withIssues('a', [issue('V3', { ackAt: 't' })], { issueDate: '2025-09-01' }),
      withIssues('b', [issue('V1')], { issueDate: '2025-01-01' }),
    ];
    expect(brief(build(docs))).toEqual(['H:OPEN:b:V1|check|false', 'G:OPEN:a:V3|info|true']);
  });

  it('the date of a document item is its issue date, else its import time', () => {
    const [a] = build([withIssues('a', [issue('V3')], { issueDate: '2025-09-01', importedAt: '2026-01-01T00:00:00Z' })]);
    const [b] = build([withIssues('b', [issue('V3')], { importedAt: '2026-01-01T00:00:00Z' })]);
    expect([a!.date, b!.date]).toEqual(['2025-09-01', '2026-01-01T00:00:00Z']);
  });

  it('countBySeverity counts every group and starts from zero', () => {
    expect(countBySeverity([])).toEqual({ decide: 0, check: 0, info: 0 });
    const items = build([
      withIssues('a', [issue('V3'), issue('V3b'), issue('V1'), issue('V4', { ackAt: 't' })]),
      doc('f', { parseStatus: 'failed' }),
    ]);
    expect(countBySeverity(items)).toEqual({ decide: 2, check: 2, info: 1 });
  });

  it('issueKeysOf lists rule|row|message for each issue, with an empty row part when there is none', () => {
    const [f] = build([withIssues('d', [issue('V2', { rowIdx: 3, message: 'm1' }), issue('V2', { rowIdx: 3, message: 'm2' })])]);
    expect(issueKeysOf(f!)).toEqual(['V2|3|m1', 'V2|3|m2']);
    const [g] = build([withIssues('d', [issue('V3', { message: 'm' })])]);
    expect(issueKeysOf(g!)).toEqual(['V3||m']);
    expect(issueKeysOf({ ...g!, issues: [] })).toEqual([]);
  });

  it('does not modify its input', () => {
    const docs = Object.freeze([Object.freeze(withIssues('d', [issue('V3')]))]) as unknown as SourceDocument[];
    expect(() => build(docs as SourceDocument[])).not.toThrow();
  });
});
