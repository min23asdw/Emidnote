import { describe, expect, it } from 'vitest';
import { mfBuy } from '../fixtures/cases';
import { parseDocument } from '@/parsers';
import { toSourceDocument } from '@/db/repository';
import { buildReviewItems } from '@/review/items';
import { buildReport, reportMailto, REPORT_TO } from '@/review/report';
import { pagesOf } from './helpers';

describe('problem report', () => {
  it('holds the structure of the problem and nothing private, and opens a mail to the maintainer', async () => {
    const outcome = parseDocument(await pagesOf({ ...mfBuy, documentNo: 'XY 12-34' }));
    const doc = toSourceDocument('a'.repeat(64), false, outcome, {
      fileName: 'สมชาย-ใจดี-statement.pdf',
      fileSize: 1,
      importedAt: '2026-01-01T00:00:00Z',
      importBatchId: 'b',
    } as never);
    doc.validation.issues.push({ rule: 'P4', level: 'ERROR', message: 'row 2202601050000001 missing: nav' });
    const items = buildReviewItems({ docs: [doc], transactions: [], cancellations: [] });
    const report = buildReport(items, new Map([[doc.id, doc]]));

    expect(report).toContain('== File 1 ==');
    expect(report).toContain('documentNo: MISSING');
    expect(report).toContain('AA 99-99');
    for (const secret of ['สมชาย', 'statement.pdf', doc.id, mfBuy.taxInvoiceNo, mfBuy.rows[0]!.orderId, 'TEST GLOBAL', '1,000.00']) {
      expect(report).not.toContain(secret);
    }

    const { href } = reportMailto(report, 'subject');
    expect(href.startsWith(`mailto:${REPORT_TO}?subject=subject&body=`)).toBe(true);
    const long = reportMailto(`${'line\n'.repeat(2000)}`, 's');
    expect(long.truncated).toBe(true);
    expect(long.href.length).toBeLessThan(2100);
  });
});
