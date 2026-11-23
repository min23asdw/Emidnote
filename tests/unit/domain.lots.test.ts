import { describe, expect, it } from 'vitest';
import Decimal from 'decimal.js';
import fc from 'fast-check';
import { DUST_UNITS, runLedger, type LedgerResult } from '@/domain/lots';
import type { Transaction } from '@/domain/types';
import { tx } from './domain.helpers';

// Wide precision so the test's own sums never round (the engine works at 40 digits).
const Wide = Decimal.clone({ precision: 80 });
const dec = (s: string) => new Wide(s);
/** Compare decimal strings by value (the engine keeps full precision). */
const eq = (actual: string, expected: string) => expect(dec(actual).toFixed(10)).toBe(dec(expected).toFixed(10));

/*
 * Hand-calculated fixture (spec §13 M4: "FIFO matches hand-calculated fixtures").
 *   B1 10 Jan  BUY 10 AAPL  gross 1,000.00 USD / 34,000.00 THB (fx 34)  fee 1.00 / 34.00  → cost 1,001 / 34,034
 *   B2 10 Feb  BUY  5 AAPL  gross   600.00 USD / 21,000.00 THB (fx 35)  fee 1.00 / 35.00  → cost   601 / 21,035
 *   S1 10 Mar  SEL 12 AAPL  gross 1,560.00 USD / 56,160.00 THB (fx 36)  fee 2.00 / 72.00  → net 1,558 / 56,088
 */
const B1 = tx({
  id: 'B1',
  date: '2025-01-10',
  type: 'BUY',
  units: '10',
  gross: ['1000.00', '34000.00'],
  fee: ['1.00', '34.00'],
});
const B2 = tx({
  id: 'B2',
  date: '2025-02-10',
  type: 'BUY',
  units: '5',
  gross: ['600.00', '21000.00'],
  fee: ['1.00', '35.00'],
});
const S1 = tx({
  id: 'S1',
  date: '2025-03-10',
  type: 'SEL',
  units: '12',
  gross: ['1560.00', '56160.00'],
  fee: ['2.00', '72.00'],
});

describe('FIFO (spec §5.1–5.2), hand-calculated', () => {
  const r = runLedger({ transactions: [S1, B2, B1], method: 'FIFO' }); // input order must not matter

  it('matches the oldest lot first and splits the second', () => {
    expect(r.matches.map((m) => [m.lotId, m.units])).toEqual([
      ['lot:B1', '10'],
      ['lot:B2', '2'],
    ]);
  });

  it('lot 1: all 10 units; proceeds 1,558 × 10/12; THB gain split into FX and price', () => {
    const m = r.matches[0]!;
    eq(m.costCcy, '1001');
    eq(m.costTHB, '34034');
    eq(m.proceedsCcy, '1298.3333333333'); // 1558 × 10 / 12
    eq(m.proceedsTHB, '46740'); // 56088 × 10 / 12
    eq(m.gainCcy, '297.3333333333');
    eq(m.gainTHB, '12706'); // 46740 − 34034
    eq(m.fxComponentTHB, '2002'); // 1001 × (36 − 34)
    eq(m.priceComponentTHB, '10704'); // 12706 − 2002
    expect(m.openDate).toBe('2025-01-10');
  });

  it('lot 2: 2 of 5 units at 601 × 2/5; the last part takes the remaining proceeds', () => {
    const m = r.matches[1]!;
    eq(m.costCcy, '240.4');
    eq(m.costTHB, '8414'); // 21035 × 2 / 5
    eq(m.proceedsCcy, '259.6666666667'); // 1558 − 1298.333…
    eq(m.proceedsTHB, '9348'); // 56088 − 46740
    eq(m.gainTHB, '934');
    eq(m.fxComponentTHB, '240.4'); // 240.4 × (36 − 35)
  });

  it('totals: gain 316.60 USD / 13,640 THB; 3 units left at 360.60 / 12,621', () => {
    const gain = r.matches.reduce((s, m) => s.plus(m.gainCcy), dec('0'));
    const gainTHB = r.matches.reduce((s, m) => s.plus(m.gainTHB), dec('0'));
    eq(gain.toFixed(), '316.6');
    eq(gainTHB.toFixed(), '13640');
    const lot2 = r.lots.find((l) => l.id === 'lot:B2')!;
    eq(lot2.unitsRemaining, '3');
    eq(lot2.costRemainingCcy, '360.6');
    eq(lot2.costRemainingTHB, '12621');
    expect(r.lots.find((l) => l.id === 'lot:B1')!.unitsRemaining).toBe('0');
    expect(r.positions).toHaveLength(1);
    const p = r.positions[0]!;
    eq(p.units, '3');
    eq(p.costBasisCcy, '360.6');
    eq(p.avgCostCcy, '120.2');
    expect([p.firstBuy, p.lastBuy, p.buyCount, p.lastTradeDate]).toEqual(['2025-01-10', '2025-02-10', 2, '2025-03-10']);
    eq(p.lastPrice, '130'); // 1560 / 12
    eq(p.lastFx!, '36');
  });
});

describe('AVERAGE (spec §5.1), hand-calculated', () => {
  const r = runLedger({ transactions: [B1, B2, S1], method: 'AVERAGE' });
  it('pool 15 units at 1,602 / 55,069; selling 12 takes 12/15 of it', () => {
    expect(r.lots).toEqual([]);
    expect(r.matches).toHaveLength(1);
    const m = r.matches[0]!;
    expect(m.lotId).toBe('avg:OFFSHORE|AAPL');
    expect(m.openDate).toBeNull();
    eq(m.costCcy, '1281.6'); // 1602 × 12 / 15
    eq(m.costTHB, '44055.2'); // 55069 × 12 / 15
    eq(m.gainCcy, '276.4');
    eq(m.gainTHB, '12032.8');
    eq(m.fxComponentTHB, '2082.4'); // 1281.6 × 36 − 44055.2
    const p = r.positions[0]!;
    eq(p.units, '3');
    eq(p.costBasisCcy, '320.4');
    eq(p.costBasisTHB, '11013.8');
    eq(p.avgCostCcy, '106.8'); // the sale leaves the average unchanged
  });
});

describe('SPECIFIC_ID', () => {
  it('uses the chosen lots: all of lot 2, then 7 of lot 1', () => {
    const r = runLedger({
      transactions: [B1, B2, S1],
      method: 'SPECIFIC_ID',
      specific: {
        S1: [
          { lotId: 'lot:B2', units: '5' },
          { lotId: 'lot:B1', units: '7' },
        ],
      },
    });
    expect(r.matches.map((m) => [m.lotId, m.units])).toEqual([
      ['lot:B2', '5'],
      ['lot:B1', '7'],
    ]);
    eq(r.matches[0]!.costCcy, '601');
    eq(r.matches[1]!.costCcy, '700.7');
    eq(r.matches.reduce((s, m) => s.plus(m.gainCcy), dec('0')).toFixed(), '256.3'); // 1558 − 1301.7
  });

  it('fills the rest of a partial choice by FIFO', () => {
    const r = runLedger({
      transactions: [B1, B2, S1],
      method: 'SPECIFIC_ID',
      specific: { S1: [{ lotId: 'lot:B2', units: '4' }] },
    });
    expect(r.matches.map((m) => [m.lotId, m.units])).toEqual([
      ['lot:B2', '4'],
      ['lot:B1', '8'],
    ]);
  });

  it.each([
    [[{ lotId: 'lot:nope', units: '1' }], /unknown lot/],
    [[{ lotId: 'lot:B2', units: '6' }], /has 5 units/],
    [
      [
        { lotId: 'lot:B2', units: '2' },
        { lotId: 'lot:B2', units: '1' },
      ],
      /twice/,
    ],
    [
      [
        { lotId: 'lot:B1', units: '10' },
        { lotId: 'lot:B2', units: '5' },
      ],
      /more units than the sale/,
    ],
  ])('rejects an invalid choice and falls back to FIFO (%#)', (choice, reason) => {
    const r = runLedger({ transactions: [B1, B2, S1], method: 'SPECIFIC_ID', specific: { S1: choice } });
    expect(r.warnings).toEqual([
      expect.objectContaining({ kind: 'SPECIFIC_ID_INVALID', reason: expect.stringMatching(reason) }),
    ]);
    expect(r.matches[0]!.lotId).toBe('lot:B1');
  });
});

describe('rounding dust (7-place units on every document)', () => {
  const buy = (id: string, units: string) =>
    tx({ id, date: `2025-01-0${id.slice(-1)}`, type: 'BUY', symbol: 'D', units, gross: ['10.00', '340.00'] });
  const sell = (units: string) =>
    tx({ id: 'ds', date: '2025-02-01', type: 'SEL', symbol: 'D', units, gross: ['30.00', '1050.00'] });

  it.each(['FIFO', 'AVERAGE'] as const)(
    '%s: selling 0.0000002 more than the documents add up to closes the position',
    (method) => {
      const r = runLedger({
        transactions: [buy('d1', '1.0000000'), buy('d2', '0.5000000'), sell('1.5000002')],
        method,
      });
      expect(r.unmatched).toEqual([]);
      expect(r.positions).toEqual([]);
      expect(r.dust).toEqual([expect.objectContaining({ kind: 'SHORT', units: '0.0000002' })]);
      expect(r.warnings).toEqual([expect.objectContaining({ kind: 'ROUNDING_DUST', dust: 'SHORT' })]);
      eq(r.matches.reduce((s, m) => s.plus(m.proceedsCcy), dec('0')).toFixed(), '30'); // all proceeds assigned
      eq(r.matches.reduce((s, m) => s.plus(m.costCcy), dec('0')).toFixed(), '20'); // all cost used
    },
  );

  it.each(['FIFO', 'AVERAGE'] as const)(
    '%s: a leftover crumb is closed into the sale that emptied the position',
    (method) => {
      const r = runLedger({
        transactions: [buy('d1', '1.0000000'), buy('d2', '0.5000001'), sell('1.5000000')],
        method,
      });
      expect(r.positions).toEqual([]);
      expect(r.dust).toEqual([expect.objectContaining({ kind: 'SWEPT', units: '0.0000001' })]);
      eq(r.matches.reduce((s, m) => s.plus(m.costCcy), dec('0')).toFixed(), '20');
    },
  );

  it('a tiny sale out of a tiny position is a real sale, not dust (found by fast-check)', () => {
    const r = runLedger({
      transactions: [
        buy('d1', '0.0000002'),
        tx({ id: 's1', date: '2025-02-01', type: 'SEL', symbol: 'D', units: '0.0000001', gross: ['0.00', '0.00'] }),
        tx({ id: 's2', date: '2025-02-02', type: 'SEL', symbol: 'D', units: '0.0000001', gross: ['0.00', '0.00'] }),
      ],
      method: 'FIFO',
    });
    expect(r.dust).toEqual([]);
    expect(r.unmatched).toEqual([]);
    expect(r.positions).toEqual([]);
  });

  it('a real shortfall or a real remainder is not dust', () => {
    const short = runLedger({ transactions: [buy('d1', '1.0000000'), sell('1.0000020')], method: 'FIFO' });
    expect(short.unmatched).toHaveLength(1);
    const partial = runLedger({ transactions: [buy('d1', '1.0000000'), sell('0.9999980')], method: 'FIFO' });
    expect(partial.positions).toHaveLength(1);
    expect(partial.dust).toEqual([]);
  });
});

describe('edge cases', () => {
  it('a 2-for-1 split doubles units and keeps cost', () => {
    const r = runLedger({
      transactions: [B1, B2, S1],
      method: 'FIFO',
      splits: [
        { market: 'OFFSHORE', symbol: 'AAPL', date: '2025-02-15', ratio: '2' },
        { market: 'OFFSHORE', symbol: 'MSFT', date: '2025-02-15', ratio: '3' }, // nothing held: ignored
      ],
    });
    expect(r.matches.map((m) => [m.lotId, m.units])).toEqual([['lot:B1', '12']]); // lot 1 now has 20
    eq(r.matches[0]!.costCcy, '600.6'); // 1001 × 12 / 20
    eq(r.positions[0]!.units, '18');
  });

  it('a split under AVERAGE scales the pool', () => {
    const r = runLedger({
      transactions: [B1],
      method: 'AVERAGE',
      splits: [{ market: 'OFFSHORE', symbol: 'AAPL', date: '2025-06-01', ratio: '0.5' }],
    });
    eq(r.positions[0]!.units, '5');
    eq(r.positions[0]!.costBasisCcy, '1001');
  });

  it('selling more than held is reported, not invented (missing earlier documents)', () => {
    const big = tx({ id: 'S9', date: '2025-03-10', type: 'SEL', units: '20', gross: ['2000.00', '70000.00'] });
    for (const method of ['FIFO', 'AVERAGE'] as const) {
      const r = runLedger({ transactions: [B1, B2, big], method });
      expect(r.warnings).toContainEqual(expect.objectContaining({ kind: 'OVERSELL', units: '5' }));
      expect(r.unmatched).toHaveLength(1);
      eq(r.unmatched[0]!.proceedsCcy, '500'); // 2000 × 5 / 20
      eq(r.unmatched[0]!.proceedsTHB, '17500');
      expect(r.positions).toEqual([]);
    }
  });

  it('a sale with nothing held at all', () => {
    const r = runLedger({ transactions: [S1], method: 'FIFO' });
    expect(r.matches).toEqual([]);
    eq(r.unmatched[0]!.proceedsCcy, '1558');
  });

  it('a free reward share: zero cost, flagged; sold later the whole amount is gain', () => {
    const rew = tx({ id: 'R1', date: '2025-01-01', type: 'REW', symbol: 'KO', units: '0.5', gross: ['0.00', '0.00'] });
    const sel = tx({
      id: 'R2',
      date: '2025-05-01',
      type: 'SEL',
      symbol: 'KO',
      units: '0.5',
      gross: ['35.00', '1190.00'],
    });
    const r = runLedger({ transactions: [rew, sel], method: 'FIFO' });
    expect(r.lots[0]).toMatchObject({ origin: 'REW', zeroCostReward: true, fxAtOpen: null });
    eq(r.matches[0]!.gainCcy, '35');
    eq(r.matches[0]!.fxComponentTHB, '0');
  });

  it('an option that expires closes at zero: the premium is the loss', () => {
    const buy = tx({
      id: 'O1',
      date: '2025-01-01',
      type: 'BUY',
      symbol: 'NVDA250822C00180000',
      units: '1',
      gross: ['120.00', '4080.00'],
    });
    const exp = tx({
      id: 'O2',
      date: '2025-08-22',
      type: 'EXP',
      symbol: 'NVDA250822C00180000',
      units: '1',
      gross: ['0.00', '0.00'],
    });
    const r = runLedger({ transactions: [buy, exp], method: 'FIFO' });
    eq(r.matches[0]!.gainCcy, '-120');
    eq(r.matches[0]!.gainTHB, '-4080');
    eq(r.matches[0]!.fxComponentTHB, '0'); // no sale rate to compare with
  });

  it('Thai and offshore books never mix, even with the same symbol', () => {
    const th = tx({
      date: '2025-01-05',
      type: 'BUY',
      symbol: 'AAPL',
      market: 'TH',
      units: '100',
      gross: ['500.00', '500.00'],
    });
    const r = runLedger({ transactions: [B1, th, S1], method: 'FIFO' });
    expect(r.positions.map((p) => [p.market, p.symbol, p.currency])).toEqual([['TH', 'AAPL', 'THB']]);
    expect(r.warnings).toContainEqual(expect.objectContaining({ kind: 'OVERSELL', units: '2' }));
  });

  it('skips rows that do not count, warns on missing THB and unsupported types', () => {
    const voided = {
      ...tx({ date: '2025-01-11', type: 'BUY', units: '100', gross: ['1.00', '34.00'] }),
      excludedReason: 'VOIDED' as const,
    };
    const noThb = tx({ id: 'N1', date: '2025-01-12', type: 'BUY', units: '1', gross: ['10.00', null] });
    const div = tx({ id: 'D1', date: '2025-01-13', type: 'DIV', units: '0', gross: ['1.00', '34.00'] });
    const r = runLedger({ transactions: [B1, voided, noThb, div], method: 'FIFO' });
    expect(r.lots.map((l) => l.id)).toEqual(['lot:B1', 'lot:N1']);
    expect(r.warnings.map((w) => w.kind)).toEqual(['THB_MISSING', 'UNSUPPORTED_TYPE']);
    expect(r.lots[1]!.fxAtOpen).toBeNull();
  });

  it('on one day, buys come before sells', () => {
    const buy = tx({
      id: 'zz-buy',
      date: '2025-04-01',
      type: 'BUY',
      symbol: 'TSM',
      units: '1',
      gross: ['200.00', '6800.00'],
    });
    const sell = tx({
      id: 'aa-sell',
      date: '2025-04-01',
      type: 'SEL',
      symbol: 'TSM',
      units: '1',
      gross: ['201.00', '6834.00'],
    });
    expect(runLedger({ transactions: [sell, buy], method: 'FIFO' }).warnings).toEqual([]);
  });

  /*
   * Several buys of one stock on one day: the oldest is the one ordered first. Dime's order number is a 6-digit
   * counter that wraps at 1,000,000 (owner's files: one day never spans more than 350k numbers), so 998000 → 999500
   * → 000700 is one morning in that order, not 000700 first.
   */
  const sameDayBuy = (id: string, orderId: string, price: string) => ({
    ...tx({ id, date: '2025-05-02', type: 'BUY', symbol: 'MSFT', units: '1', gross: [price, '0'] }),
    orderId,
  });
  const sameDaySell = tx({ id: 's', date: '2025-05-09', type: 'SEL', symbol: 'MSFT', units: '1', gross: ['5', '0'] });

  it('on one day, buys are used in order-number order, across the counter wrap', () => {
    const buys = [sameDayBuy('a', '000700', '3.00'), sameDayBuy('b', '999500', '2.00'), sameDayBuy('c', '998000', '1.00')];
    const r = runLedger({ transactions: [...buys, sameDaySell], method: 'FIFO' });
    expect(r.lots.map((l) => l.id)).toEqual(['lot:c', 'lot:b', 'lot:a']);
    expect(r.matches.map((m) => m.lotId)).toEqual(['lot:c']);
  });

  it('on one day, order numbers that are not 6 digits fall back to the stable id order', () => {
    const buys = [sameDayBuy('b', 'X-2', '2.00'), sameDayBuy('a', 'X-1', '1.00')];
    const r = runLedger({ transactions: [...buys, sameDaySell], method: 'FIFO' });
    expect(r.lots.map((l) => l.id)).toEqual(['lot:a', 'lot:b']);
  });
});

/** Random trade sequences for one ticker: integers of 1/10,000,000 units, like Dime's 7 places. */
const tradeSeq = fc.array(
  fc.record({
    sell: fc.boolean(),
    units: fc.integer({ min: 1, max: 50_000_000 }),
    price: fc.integer({ min: 1, max: 100_000 }),
    fee: fc.integer({ min: 0, max: 500 }),
    fx: fc.integer({ min: 30_00, max: 37_00 }),
  }),
  { minLength: 1, maxLength: 40 },
);

type Step = { sell: boolean; units: number; price: number; fee: number; fx: number };

function toTxs(seq: Step[]): Transaction[] {
  return seq.map((s, i) => {
    const units = new Wide(s.units).div(1e7).toFixed(7);
    const gross = new Wide(s.units).mul(s.price).div(1e9).toFixed(2); // price in cents
    const fx = new Wide(s.fx).div(100);
    const fee = new Wide(s.fee).div(100);
    return tx({
      id: `p${String(i).padStart(3, '0')}`,
      date: new Date(Date.UTC(2025, 0, 1 + i * 3)).toISOString().slice(0, 10), // one trade every 3 days
      type: s.sell ? 'SEL' : 'BUY',
      units,
      gross: [gross, new Wide(gross).mul(fx).toFixed(2)],
      fee: [fee.toFixed(2), fee.mul(fx).toFixed(2)],
    });
  });
}

/** DUST_UNITS in the generator's integer steps of 1/10,000,000 unit. */
const DUST_STEPS = Number(DUST_UNITS) * 1e7;

/** The same steps, but no sale exceeds what is held, and a final sale empties the position. */
function sellOut(seq: Step[]): Step[] {
  let held = 0;
  const out: Step[] = [];
  for (const s of seq) {
    if (s.sell) {
      if (held === 0) continue;
      const units = Math.min(s.units, held);
      // The engine sweeps a leftover crumb (≤ DUST_UNITS, under 1% of the sale) into that sale, so it is no longer
      // held; selling it again would be a sale of nothing.
      const rest = held - units;
      held = rest > 0 && rest <= DUST_STEPS && rest * 100 < units ? 0 : rest;
      out.push({ ...s, units });
    } else {
      held += s.units;
      out.push(s);
    }
  }
  if (held > 0) out.push({ sell: true, units: held, price: 100, fee: 1, fx: 3500 });
  return out;
}

const sum = (xs: readonly string[]) => xs.reduce((s, x) => s.plus(x), dec('0'));

function invariants(txs: Transaction[], r: LedgerResult) {
  const bought = sum(txs.filter((t) => t.type === 'BUY').map((t) => t.units));
  const sold = sum(txs.filter((t) => t.type === 'SEL').map((t) => t.units));
  const matched = sum(r.matches.map((m) => m.units));
  const unmatched = sum(r.unmatched.map((u) => u.units));
  const held = sum(r.positions.map((p) => p.units));
  // Σ units never negative; every unit sold is either matched or reported
  expect(held.gte(0), 'held>=0').toBe(true);
  const short = sum(r.dust.filter((d) => d.kind === 'SHORT').map((d) => d.units));
  const swept = sum(r.dust.filter((d) => d.kind === 'SWEPT').map((d) => d.units));
  expect(matched.plus(unmatched).plus(short).minus(swept).eq(sold), 'units sold').toBe(true);
  expect(held.plus(matched).eq(bought), 'units bought').toBe(true);
  // cost conservation: what was paid = cost of what was sold + cost of what is held (exactly)
  const paid = sum(txs.filter((t) => t.type === 'BUY').flatMap((t) => [t.gross.ccy, t.feeInclVat.ccy]));
  const paidTHB = sum(txs.filter((t) => t.type === 'BUY').flatMap((t) => [t.gross.thb!, t.feeInclVat.thb!]));
  expect(
    sum(r.matches.map((m) => m.costCcy))
      .plus(sum(r.positions.map((p) => p.costBasisCcy)))
      .eq(paid),
    'cost ccy',
  ).toBe(true);
  expect(
    sum(r.matches.map((m) => m.costTHB))
      .plus(sum(r.positions.map((p) => p.costBasisTHB)))
      .eq(paidTHB),
    'cost thb',
  ).toBe(true);
  // proceeds conservation: the document's net amounts are shared out exactly
  const net = sum(txs.filter((t) => t.type === 'SEL').map((t) => dec(t.gross.ccy).minus(t.feeInclVat.ccy).toFixed()));
  expect(
    sum(r.matches.map((m) => m.proceedsCcy))
      .plus(sum(r.unmatched.map((u) => u.proceedsCcy)))
      .eq(net),
    'proceeds',
  ).toBe(true);
  for (const m of r.matches) {
    expect(dec(m.gainTHB).eq(dec(m.fxComponentTHB).plus(m.priceComponentTHB)), 'gain split').toBe(true);
    expect(dec(m.units).gt(0), 'units>0').toBe(true);
  }
}

describe('properties (spec §12: Σ units never negative, cost conservation)', () => {
  it.each(['FIFO', 'AVERAGE'] as const)('%s', (method) => {
    fc.assert(
      fc.property(tradeSeq, (seq) => {
        const txs = toTxs(seq);
        invariants(txs, runLedger({ transactions: txs, method }));
      }),
      { numRuns: 300 },
    );
  });

  it('FIFO and AVERAGE agree on totals once everything is sold', () => {
    fc.assert(
      fc.property(tradeSeq, (seq) => {
        const txs = toTxs(sellOut(seq));
        const f = runLedger({ transactions: txs, method: 'FIFO' });
        const a = runLedger({ transactions: txs, method: 'AVERAGE' });
        expect(f.unmatched).toEqual([]);
        expect(f.positions).toEqual([]);
        expect(a.positions).toEqual([]);
        expect(sum(f.matches.map((m) => m.gainCcy)).eq(sum(a.matches.map((m) => m.gainCcy)))).toBe(true);
        expect(sum(f.matches.map((m) => m.gainTHB)).eq(sum(a.matches.map((m) => m.gainTHB)))).toBe(true);
      }),
      { numRuns: 100 },
    );
  });
});
