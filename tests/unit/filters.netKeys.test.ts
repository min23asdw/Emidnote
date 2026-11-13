import { describe, expect, it } from 'vitest';
import { groupSum } from '@/features/transactions/filters';
import type { TxRow } from '@/export/txRows';

const row = (over: Record<string, unknown>) => over as unknown as TxRow;

// One BUY (in) and one SELL (out) with every amount column filled, plus a cancelled row that never counts.
const rows = [
  row({
    type: 'BUY',
    units: '10',
    grossCcy: '100',
    grossThb: '3400',
    totalCcy: '101',
    totalThb: '3434',
    feeCcy: '1',
    feeThb: '34',
    whtCcy: '0.5',
    whtThb: '17',
  }),
  row({
    type: 'SEL',
    units: '4',
    grossCcy: '40',
    grossThb: '1400',
    totalCcy: '39',
    totalThb: '1366',
    feeCcy: '0.5',
    feeThb: '17',
    whtCcy: '0.2',
    whtThb: '7',
  }),
  row({
    type: 'BUY',
    units: '99',
    grossCcy: '999',
    grossThb: '999',
    totalCcy: '999',
    totalThb: '999',
    feeCcy: '9',
    feeThb: '9',
    whtCcy: '9',
    whtThb: '9',
    excludedReason: 'VOIDED',
  }),
];

describe('groupSum: which columns are net (in - out) and which are plain sums', () => {
  it.each([
    ['units', '6'], // 10 - 4
    ['grossCcy', '60'], // 100 - 40
    ['grossThb', '2000'], // 3400 - 1400
    ['totalCcy', '62'], // 101 - 39
    ['totalThb', '2068'], // 3434 - 1366
  ] as const)('%s is net', (key, expected) => {
    expect(groupSum(rows, key)).toBe(expected);
  });

  it.each([
    ['feeCcy', '1.5'], // 1 + 0.5
    ['feeThb', '51'], // 34 + 17
    ['whtCcy', '0.7'], // 0.5 + 0.2
    ['whtThb', '24'], // 17 + 7
  ] as const)('%s is added on both sides', (key, expected) => {
    expect(groupSum(rows, key)).toBe(expected);
  });

  it('a null amount is skipped, not counted as zero or crashing', () => {
    const withNull = [...rows, row({ type: 'BUY', units: '1', grossThb: null, feeThb: null })];
    expect(groupSum(withNull, 'grossThb')).toBe('2000');
    expect(groupSum(withNull, 'feeThb')).toBe('51');
    expect(groupSum(withNull, 'units')).toBe('7');
  });
});
