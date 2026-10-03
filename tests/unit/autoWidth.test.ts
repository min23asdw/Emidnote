import { describe, expect, it } from 'vitest';
import { fitWidths, type Measure } from '@/features/transactions/autoWidth';
import { TX_COLUMNS } from '@/export/columns';
import type { TxRow } from '@/export/txRows';

/** 7px per character: enough to compare widths without a canvas. */
const measure: Measure = (text) => text.length * 7;
const label = (k: string) => (k.startsWith('col.') ? k.slice(4) : k);

const row = (over: Partial<TxRow>): TxRow =>
  ({
    id: 'x',
    symbol: 'KO',
    exchangeMic: 'XNYS',
    type: 'BUY',
    units: '1.0000000',
    totalThb: '100.00',
    fileName: 'a.pdf',
    tradeDate: '2025-07-18',
    settlementDate: '2025-07-21',
    check: 'OK',
    rowWarnings: [],
    ...over,
  }) as TxRow;

describe('auto-fit column widths', () => {
  it('fits the widest value, not the first one', () => {
    const narrow = fitWidths([row({})], measure, 'th', label);
    const wide = fitWidths(
      [row({}), row({ totalThb: '1234567.89', fileName: 'Dime_offshore_confirmationNote_DIMEOS20250721000808.pdf' })],
      measure,
      'th',
      label,
    );
    expect(wide.totalThb).toBeGreaterThan(narrow.totalThb!);
    expect(wide.fileName).toBeGreaterThan(narrow.fileName!);
  });

  it('is never narrower than the header and caps very long content', () => {
    const w = fitWidths([row({ fileName: 'x'.repeat(500) })], measure, 'en', label);
    expect(w.fileName).toBe(360);
    expect(w.currency).toBeGreaterThanOrEqual('currency'.length * 7);
  });

  it('makes room for the "not counted" icon only when such rows exist', () => {
    const plain = fitWidths([row({})], measure, 'th', label);
    const excluded = fitWidths([row({ excludedReason: 'VOIDED' })], measure, 'th', label);
    expect(excluded.type).toBeGreaterThan(plain.type!);
  });

  it('falls back to the defaults without a canvas or rows', () => {
    const w = fitWidths([], null, 'th', label);
    for (const c of TX_COLUMNS) expect(w[c.key]).toBe(c.width);
  });
});
