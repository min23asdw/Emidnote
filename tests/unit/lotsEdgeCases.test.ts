import { describe, expect, it } from 'vitest';
import { DUST_UNITS, runLedger } from '@/domain/lots';
import { tx } from './domain.helpers';

/*
 * Edge cases the main lots tests do not pin (found by mutation testing: flipping each comparison below left the
 * original suite green). Expected values are worked out by hand in the comments.
 */

describe('sale-side deductions', () => {
  it('a sale takes off its fee and withholding tax, in both currencies', () => {
    const buy = tx({
      id: 'b',
      date: '2025-01-10',
      type: 'BUY',
      symbol: 'WHT',
      units: '10',
      gross: ['100.00', '3400.00'],
      fee: ['1.00', '34.00'],
    });
    const sell = tx({
      id: 's',
      date: '2025-02-10',
      type: 'SEL',
      symbol: 'WHT',
      units: '10',
      gross: ['120.00', '4200.00'],
      fee: ['1.00', '35.00'],
      wht: ['0.50', '17.50'],
    });
    const r = runLedger({ transactions: [buy, sell], method: 'FIFO' });
    expect(r.matches).toHaveLength(1);
    expect(r.matches[0]).toMatchObject({
      proceedsCcy: '118.5', // 120 − 1 fee − 0.5 tax
      proceedsTHB: '4147.5', // 4200 − 35 − 17.5
      costCcy: '101', // 100 + 1 fee
      costTHB: '3434', // 3400 + 34
      gainCcy: '17.5',
      gainTHB: '713.5', // 4147.5 − 3434
      // fx buy 3400/100 = 34, fx sell 4200/120 = 35: 101 × (35 − 34)
      fxComponentTHB: '101',
      priceComponentTHB: '612.5',
    });
  });

  it('a Thai stock sale deducts fee and withholding tax from THB proceeds', () => {
    const th = (id: string, date: string, type: 'BUY' | 'SEL', gross: string, fee: string, wht = '0.00') =>
      tx({ id, date, type, symbol: 'PTT', market: 'TH', units: '100', gross: [gross, gross], fee: [fee, fee], wht: [wht, wht] });
    const r = runLedger({
      transactions: [th('b', '2025-01-10', 'BUY', '3000.00', '10.00'), th('s', '2025-02-10', 'SEL', '3500.00', '12.00', '5.00')],
      method: 'AVERAGE',
    });
    expect(r.matches[0]).toMatchObject({
      proceedsTHB: '3483', // 3500 − 12 − 5
      costTHB: '3010',
      gainTHB: '473',
      fxComponentTHB: '0', // THB stock: rate 1 on both sides
    });
  });
});

describe('splits on the day of a trade', () => {
  const buy = tx({ id: 'b', date: '2025-01-10', type: 'BUY', symbol: 'SPL', units: '10', gross: ['100.00', '3400.00'] });
  const sellAll = tx({
    id: 's',
    date: '2025-02-03',
    type: 'SEL',
    symbol: 'SPL',
    units: '20',
    gross: ['300.00', '10200.00'],
  });
  const splits = [{ market: 'OFFSHORE' as const, symbol: 'SPL', date: '2025-02-03', ratio: '2' }];

  it.each(['FIFO', 'AVERAGE'] as const)('%s: a split dated on the sale day is applied before the sale', (method) => {
    const r = runLedger({ transactions: [buy, sellAll], method, splits });
    expect(r.unmatched).toEqual([]);
    expect(r.matches.map((m) => m.units)).toEqual(['20']); // 10 × 2
    expect(r.matches[0]!.costCcy).toBe('100'); // cost does not change with the split
    expect(r.positions).toEqual([]);
  });

  it('a split dated after the sale does not reach it', () => {
    const later = [{ ...splits[0]!, date: '2025-02-04' }];
    const r = runLedger({ transactions: [buy, sellAll], method: 'FIFO', splits: later });
    expect(r.matches.map((m) => m.units)).toEqual(['10']);
    expect(r.unmatched.map((u) => u.units)).toEqual(['10']);
  });
});

describe('rounding dust boundaries', () => {
  const buy = (units: string) =>
    tx({ id: 'b', date: '2025-01-02', type: 'BUY', symbol: 'D', units, gross: ['10.00', '340.00'] });
  const sell = (units: string) =>
    tx({ id: 's', date: '2025-02-01', type: 'SEL', symbol: 'D', units, gross: ['10.00', '350.00'] });

  it('the dust limit is 0.000001 units, and a crumb of exactly that size still counts as dust', () => {
    expect(DUST_UNITS).toBe('0.000001');
    const short = runLedger({ transactions: [buy('100.0000000'), sell('100.0000010')], method: 'FIFO' });
    expect(short.dust).toEqual([expect.objectContaining({ kind: 'SHORT', units: '0.000001' })]);
    expect(short.unmatched).toEqual([]);
    const swept = runLedger({ transactions: [buy('100.0000010'), sell('100.0000000')], method: 'FIFO' });
    expect(swept.dust).toEqual([expect.objectContaining({ kind: 'SWEPT', units: '0.000001' })]);
    expect(swept.positions).toEqual([]);
  });

  it('one more digit (0.0000011) is a real difference', () => {
    const short = runLedger({ transactions: [buy('100.0000000'), sell('100.0000011')], method: 'FIFO' });
    expect(short.dust).toEqual([]);
    expect(short.unmatched.map((u) => u.units)).toEqual(['0.0000011']);
    const left = runLedger({ transactions: [buy('100.0000011'), sell('100.0000000')], method: 'FIFO' });
    expect(left.dust).toEqual([]);
    expect(left.positions.map((p) => p.units)).toEqual(['0.0000011']);
  });

  it('a crumb must be under 1% of the sale: exactly 1% is a real shortfall', () => {
    // sell 0.0001, hold 0.000099: the 0.000001 short is exactly 1% of 0.0001
    const exact = runLedger({ transactions: [buy('0.0000990'), sell('0.0001000')], method: 'FIFO' });
    expect(exact.dust).toEqual([]);
    expect(exact.unmatched.map((u) => u.units)).toEqual(['0.000001']);
    // hold 0.0000991: the short is 0.0000009, under 1%
    const under = runLedger({ transactions: [buy('0.0000991'), sell('0.0001000')], method: 'FIFO' });
    expect(under.dust).toEqual([expect.objectContaining({ kind: 'SHORT', units: '0.0000009' })]);
  });

  it('2.5% of the sale is not a crumb even when tiny in absolute terms', () => {
    // sell 0.00004, hold 0.000039: short 0.000001 = 2.5%
    const r = runLedger({ transactions: [buy('0.0000390'), sell('0.0000400')], method: 'FIFO' });
    expect(r.dust).toEqual([]);
    expect(r.unmatched.map((u) => u.units)).toEqual(['0.000001']);
  });
});

describe('same-day ordering ties', () => {
  it('buys on one day with non-counter order ids: the earlier settlement date is used first', () => {
    const mk = (id: string, settlement: string) => ({
      ...tx({ id, date: '2025-05-02', type: 'BUY', symbol: 'T', units: '1', gross: ['1.00', '34.00'] }),
      settlementDate: settlement,
    });
    const r = runLedger({ transactions: [mk('a', '2025-05-06'), mk('b', '2025-05-05')], method: 'FIFO' });
    expect(r.lots.map((l) => l.id)).toEqual(['lot:b', 'lot:a']);
  });

  it('a sale on the same day as buys uses those buys (and its own day-mates come first by order)', () => {
    const buy = tx({ id: 'zz-buy', date: '2025-04-01', type: 'BUY', symbol: 'TSM', units: '1', gross: ['200.00', '6800.00'] });
    const sell = tx({ id: 'aa-sell', date: '2025-04-01', type: 'SEL', symbol: 'TSM', units: '1', gross: ['201.00', '6834.00'] });
    const r = runLedger({ transactions: [sell, buy], method: 'FIFO' });
    expect(r.matches.map((m) => [m.lotId, m.gainCcy, m.gainTHB])).toEqual([['lot:zz-buy', '1', '34']]);
  });
});

describe('SPECIFIC_ID rejects bad choices and falls back to FIFO', () => {
  const lot = (id: string, symbol: string, date: string) =>
    tx({ id, date, type: 'BUY', symbol, units: '5', gross: ['50.00', '1700.00'] });
  const aaa1 = lot('A1', 'AAA', '2025-01-01');
  const aaa2 = lot('A2', 'AAA', '2025-01-02');
  const bbb = lot('B1', 'BBB', '2025-01-01');
  const sale = tx({ id: 'S', date: '2025-02-01', type: 'SEL', symbol: 'AAA', units: '3', gross: ['45.00', '1530.00'] });

  it('a lot of another ticker is not allowed', () => {
    const r = runLedger({
      transactions: [aaa1, aaa2, bbb, sale],
      method: 'SPECIFIC_ID',
      specific: { S: [{ lotId: 'lot:B1', units: '3' }] },
    });
    expect(r.warnings).toEqual([expect.objectContaining({ kind: 'SPECIFIC_ID_INVALID', txId: 'S' })]);
    expect(r.matches.map((m) => [m.lotId, m.units])).toEqual([['lot:A1', '3']]); // FIFO instead
    expect(r.lots.find((l) => l.id === 'lot:B1')!.unitsRemaining).toBe('5'); // the other ticker is untouched
  });

  it('choosing zero units from a lot is invalid', () => {
    const r = runLedger({
      transactions: [aaa1, aaa2, sale],
      method: 'SPECIFIC_ID',
      specific: { S: [{ lotId: 'lot:A2', units: '0' }] },
    });
    expect(r.warnings).toEqual([expect.objectContaining({ kind: 'SPECIFIC_ID_INVALID', txId: 'S' })]);
    expect(r.matches.map((m) => [m.lotId, m.units])).toEqual([['lot:A1', '3']]);
  });

  it('taking exactly the units a lot has is valid', () => {
    const r = runLedger({
      transactions: [aaa1, aaa2, { ...sale, units: '5' }],
      method: 'SPECIFIC_ID',
      specific: { S: [{ lotId: 'lot:A2', units: '5' }] },
    });
    expect(r.warnings).toEqual([]);
    expect(r.matches.map((m) => [m.lotId, m.units])).toEqual([['lot:A2', '5']]);
  });
});

describe('lot origins', () => {
  it('a reward share that cost something is not flagged as free; an exchange share opens a lot', () => {
    const paid = tx({ id: 'r1', date: '2025-01-01', type: 'REW', symbol: 'R', units: '1', gross: ['5.00', '170.00'] });
    const free = tx({ id: 'r2', date: '2025-01-02', type: 'REW', symbol: 'R', units: '1', gross: ['0.00', '0.00'] });
    const exc = tx({ id: 'e1', date: '2025-01-03', type: 'EXC', symbol: 'E', units: '2', gross: ['20.00', '680.00'] });
    const r = runLedger({ transactions: [paid, free, exc], method: 'FIFO' });
    expect(r.lots.map((l) => [l.id, l.origin, l.zeroCostReward ?? false])).toEqual([
      ['lot:r1', 'REW', false],
      ['lot:r2', 'REW', true],
      ['lot:e1', 'EXC', false],
    ]);
    expect(r.positions.map((p) => [p.symbol, p.units, p.costBasisCcy])).toEqual([
      ['E', '2', '20'],
      ['R', '2', '5'],
    ]);
  });
});
