import { describe, expect, it } from 'vitest';
import type { SourceDocument } from '@/domain/types';
import { traceCode } from '@/review/trace';

const doc = (over: Partial<SourceDocument>): SourceDocument =>
  ({ docType: 'MF_CONFIRMATION_NOTE', validation: { issues: [] }, parsedRows: [], ...over }) as unknown as SourceDocument;

describe('traceCode', () => {
  it('spells out what a fund note read: parser, header, summary, rows, issues', () => {
    const d = doc({
      taxInvoiceNo: 'DIMEMF20261204000001',
      effectiveDate: '2026-12-04',
      issueDate: '2026-12-04',
      accountType: 'Mutual Fund',
      summary: { totalBuyTHB: '100.00', totalFeeExVatTHB: '0.00', totalVatTHB: '0.00' },
      parsedRows: [{ market: 'TH', instrument: 'FUND', type: 'BUY' }, { market: 'TH', instrument: 'FUND', type: 'BUY' }] as never,
      validation: { issues: [{ rule: 'P2', level: 'WARN', message: 'x' }] },
    });
    expect(traceCode(d)).toBe('trace:323.101110.1011.B2.P2W');
  });

  it('marks a file with nothing read and an acknowledged error', () => {
    const d = doc({ docType: 'UNKNOWN', validation: { issues: [{ rule: 'P1', level: 'ERROR', message: 'x', ackAt: 't' }] } });
    expect(traceCode(d)).toBe('trace:000.000000.0000.0.P1Ea');
  });
});
