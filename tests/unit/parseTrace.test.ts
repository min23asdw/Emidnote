import { describe, expect, it } from 'vitest';
import { mfBuy } from '../fixtures/cases';
import { parseDocument } from '@/parsers';
import { formatTrace, shape } from '@/parsers/trace';
import { pagesOf } from './helpers';

describe('parse trace', () => {
  it('shapes text: digits 9, capitals A, lower case a, Thai ก', () => {
    expect(shape('DN 202612043771')).toBe('AA 999999999999');
    expect(shape('Ab-1.5 กข')).toBe('Aa-9.9 กก');
  });

  it('says what each parser scored and what sat by each label, with no file content', async () => {
    const out = parseDocument(await pagesOf(mfBuy));
    if (out.kind !== 'parsed') throw new Error('expected parsed');
    const t = out.result.trace!;
    expect(t.chosen).toBe('dime.mf.cn@1');
    expect(Object.keys(t.scores)).toHaveLength(5);
    expect(t.scores['dime.mf.cn@1']).toBe(1);
    expect(t.labels.map((l) => l.name)).toEqual(expect.arrayContaining(['taxInvoiceNo', 'documentNo', 'sub', 'vat']));
    expect(t.tables[0]).toMatchObject({ page: 1, anchors: 1, rows: 1 });
    expect(t.rows).toEqual([{ type: 'BUY', missing: [], issues: [] }]);

    // Apart from the digit shapes (9s), no run of one repeated digit such as 11111111: the e2e password check
    // (import.spec.ts) searches stored data for the test passwords, which look like that.
    expect(JSON.stringify(t)).not.toMatch(/([0-8])\1{5,}/);

    // Nothing from the file: no invoice number, document number, order id, fund name, amount.
    const text = JSON.stringify(t) + formatTrace(t);
    for (const secret of [
      mfBuy.taxInvoiceNo,
      '202601070001',
      mfBuy.rows[0]!.orderId,
      'TEST GLOBAL',
      '1,000.00',
      '2.67',
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it('shows a rejected value by shape when a header field is not found', async () => {
    const pages = await pagesOf({ ...mfBuy, documentNo: 'XY 12-34' });
    const out = parseDocument(pages);
    if (out.kind !== 'parsed') throw new Error('expected parsed');
    const doc = out.result.trace!.labels.find((l) => l.name === 'documentNo')!;
    expect(doc.found).toBe(false);
    expect(doc.window.some((w) => w.s === 'AA 99-99' && !w.ok)).toBe(true);
    expect(formatTrace(out.result.trace!)).toContain('header documentNo: MISSING');
  });
});
