import { describe, expect, it } from 'vitest';
import { flowSums, groupSum } from '@/features/transactions/filters';
import type { TxRow } from '@/export/txRows';

const row = (type: string, units: string, totalThb: string, feeThb: string, excluded = false) =>
  ({ type, units, totalThb, feeThb, ...(excluded ? { excludedReason: 'VOIDED' } : {}) }) as unknown as TxRow;

const rows = [
  row('BUY', '10', '3400.00', '5.00'),
  row('BUY', '5', '1750.00', '3.00'),
  row('SEL', '12', '4800.00', '7.00'),
  row('REW', '0.1', '0.00', '0.00'),
  row('BUY', '99', '99999.00', '9.00', true), // cancelled: never counts
];

describe('transaction sums by direction', () => {
  it('splits bought and sold instead of adding them (turnover is not a portfolio value)', () => {
    expect(flowSums(rows, 'totalThb')).toEqual({ bought: '5150', sold: '4800', net: '350' });
  });

  it('group rows: units and amounts net (buys − sells), fees added on both sides', () => {
    expect(groupSum(rows, 'units')).toBe('3.1'); // 10 + 5 + 0.1 − 12 = units still held
    expect(groupSum(rows, 'totalThb')).toBe('350');
    expect(groupSum(rows, 'feeThb')).toBe('15');
  });
});
