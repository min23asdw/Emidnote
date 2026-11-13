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

  it('gives exact widths: max(header, content, 56) plus 26 of padding, for text, badge and number columns', () => {
    const w = fitWidths([row({})], measure, 'en', label);
    // symbol: "KO" bold 14 + 4 + "XNYS" small 28 = 46; header "symbol" 42 + 16 + 4 = 62 wins
    expect(w.symbol).toBe(62 + 26);
    // type badge: "BUY" 21 + 16 = 37; header "type" = 28 + 20 = 48; the 56 minimum wins
    expect(w.type).toBe(56 + 26);
    // totalThb: formatDec('100.00', 2) = "100.00" (6 chars = 42); header "totalThb" = 56 + 20 = 76 wins
    expect(w.totalThb).toBe(76 + 26);
  });

  it('measures a number column by its widest integer part, not its longest string', () => {
    const narrow = fitWidths([row({ totalThb: '99.123456' }), row({ totalThb: '100.00' })], measure, 'en', label);
    const same = fitWidths([row({ totalThb: '100.00' })], measure, 'en', label);
    expect(narrow.totalThb).toBe(same.totalThb); // "100.00" is wider than "99.12"
    const big = fitWidths([row({ totalThb: '1234567.89' }), row({ totalThb: '1.00' })], measure, 'en', label);
    expect(big.totalThb).toBe(Math.round(Math.max(56, 76, '1,234,567.89'.length * 7) + 26)); // grouped like the cell
  });

  it('adds room for the edited mark in the check column only when a row was edited', () => {
    const base = fitWidths([row({ check: 'OK' })], measure, 'en', label);
    const edited = fitWidths([row({ check: 'OK', manualOverride: true } as Partial<TxRow>)], measure, 'en', label);
    expect(edited.check! - base.check!).toBe(16);
  });

  it('stays between 82 (56 minimum + 26 padding) and 360 whatever the content', () => {
    const w = fitWidths([row({ symbol: 'S'.repeat(300) })], measure, 'en', label);
    for (const v of Object.values(w)) {
      expect(v).toBeGreaterThanOrEqual(82);
      expect(v).toBeLessThanOrEqual(360);
    }
    expect(w.symbol).toBe(360);
  });
});
