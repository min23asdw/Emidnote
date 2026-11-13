import { describe, expect, it } from 'vitest';
import Decimal from 'decimal.js';
import { marginalRate, progressiveTax, roomInBracket, taxTable, TAX_TABLES } from '@/domain/tax/brackets';
import { foreignTaxCredit } from '@/domain/tax/ftc';
import { computeTax, NO_FOREIGN } from '@/domain/tax/income';
import { pnd90Lines } from '@/domain/tax/pnd90';
import type { TaxYearResult } from '@/domain/tax/model';
import { allocate, type AllocatorInput } from '@/domain/tax/allocator';
import type { RealizedMatch } from '@/domain/lots';
import type { CashMovement, Dividend, OtherIncome } from '@/domain/tax/types';

/**
 * Boundary and rule checks added after mutation testing: each assertion below was written to fail when a comparison
 * is flipped (< vs <=), a rate or section is changed, or a credit is dropped. Expected values are worked by hand.
 */
const eq = (a: string | undefined, b: string) => expect(new Decimal(a ?? 'NaN').eq(b), `${a} = ${b}`).toBe(true);
const { table } = taxTable(2025);
const B = table.brackets;

describe('Thai brackets exactly at their thresholds (every bundled year)', () => {
  // [upper edge of bracket, rate below it, rate above it, tax at the edge]
  const edges: [string, string, string, string][] = [
    ['150000', '0', '0.05', '0'],
    ['300000', '0.05', '0.10', '7500'], // 150,000 × 5%
    ['500000', '0.10', '0.15', '27500'], // + 200,000 × 10%
    ['750000', '0.15', '0.20', '65000'], // + 250,000 × 15%
    ['1000000', '0.20', '0.25', '115000'], // + 250,000 × 20%
    ['2000000', '0.25', '0.30', '365000'], // + 1,000,000 × 25%
    ['5000000', '0.30', '0.35', '1265000'], // + 3,000,000 × 30%
  ];

  it.each(TAX_TABLES.map((t) => [t.year, t.brackets] as const))('%s: edges, one baht below and above', (_y, b) => {
    for (const [edge, below, above, taxAt] of edges) {
      const e = new Decimal(edge);
      eq(progressiveTax(edge, b), taxAt);
      expect(marginalRate(e.minus(1).toFixed(), b), `rate below ${edge}`).toBe(below);
      expect(marginalRate(edge, b), `rate at ${edge}`).toBe(above); // the next baht is in the higher bracket
      eq(progressiveTax(e.plus(1).toFixed(), b), new Decimal(taxAt).plus(above).toFixed());
    }
  });

  it('room to the next bracket is the whole next bracket at an edge', () => {
    eq(roomInBracket('150000', B)!, '150000'); // 150,000 → 300,000
    eq(roomInBracket('149999', B)!, '1');
    eq(roomInBracket('500000', B)!, '250000');
    expect(roomInBracket('5000000', B)).toBeNull();
  });
});

describe('computeTax rules', () => {
  const run = (otherIncome: OtherIncome[], foreign = NO_FOREIGN, gainSection?: '40(8)') =>
    computeTax({ table, otherIncome, deductions: [], foreign, ...(gainSection ? { gainSection } : {}) });

  it('40(2) counts toward the 50% / 100,000 standard expense, like 40(1)', () => {
    eq(run([{ id: 'f', section: '40(2)', amount: '100000' }]).expenses, '50000');
    // 40(1) 150,000 + 40(2) 100,000 = 250,000 → 50% = 125,000, capped at 100,000 together
    eq(run([{ id: 'a', section: '40(1)', amount: '150000' }, { id: 'b', section: '40(2)', amount: '100000' }]).expenses, '100000');
  });

  it('Thai tax withheld is credited for 40(1), 40(2) and 40(4) only', () => {
    const r = run([
      { id: 'a', section: '40(1)', amount: '100000', whtPaid: '1000' },
      { id: 'b', section: '40(2)', amount: '100000', whtPaid: '200' },
      { id: 'c', section: '40(4)', amount: '100000', whtPaid: '30' },
      { id: 'd', section: '40(5)', amount: '100000', whtPaid: '4000' }, // ignored
    ]);
    eq(r.whtPaid, '1230');
    // payable = tax − credit(0) − withheld, so it goes negative (a refund) when nothing else is due
    eq(r.payable, new Decimal(r.tax).minus(1230).toFixed());
  });

  it('48(2) check: more than 1,000,000 of 40(5)–(8) triggers it, exactly 1,000,000 does not', () => {
    expect(run([{ id: 'r', section: '40(5)', amount: '1000000' }]).section48_2Check).toBe(false);
    expect(run([{ id: 'r', section: '40(5)', amount: '1000001' }]).section48_2Check).toBe(true);
    // gain counts when taxed as 40(8): 600,000 + 400,000 = 1,000,000 → no; + 1 → yes
    const g = (gain: string) => run([{ id: 'r', section: '40(5)', amount: '600000' }], { ...NO_FOREIGN, gainTHB: gain }, '40(8)');
    expect(g('400000').section48_2Check).toBe(false);
    expect(g('400001').section48_2Check).toBe(true);
  });

  it('effective rate is tax ÷ assessable income (not net income)', () => {
    const r = run([{ id: 's', section: '40(1)', amount: '600000' }]);
    // net = 600,000 − 100,000 − 60,000 = 440,000; tax = 7,500 + 140,000 × 10% = 21,500
    eq(r.tax, '21500');
    expect(new Decimal(r.effectiveRate).toFixed(6)).toBe('0.035833'); // 21,500 ÷ 600,000 (÷ net would give 0.048864)
  });

  it('only dividends bear US tax: the credit limit uses the dividend share, not gain or interest', () => {
    const r = run([{ id: 's', section: '40(1)', amount: '600000' }], {
      gainTHB: '100000',
      dividendGrossTHB: '50000',
      dividendWhtTHB: '7500',
      interestTHB: '50000',
    });
    // total 800,000; net 800,000 − 100,000 − 60,000 = 640,000; tax = 27,500 + 140,000 × 15% = 48,500
    eq(r.tax, '48500');
    // limit = 50,000 ÷ 800,000 × 48,500 = 3,031.25 (gain would give 150,000 ÷ 800,000 × 48,500 = 9,093.75)
    eq(r.ftc.limit, '3031.25');
    eq(r.ftc.credit, '3031.25');
    eq(r.ftc.excess, '4468.75');
    eq(r.payable, '45468.75'); // 48,500 − 3,031.25
  });

  it('foreign tax credit: foreign income above the total is capped at the total', () => {
    const c = foreignTaxCredit({ foreignTaxTHB: '1000', foreignIncomeTHB: '2000', totalIncomeTHB: '1000', thaiTaxTHB: '300' });
    eq(c.limit, '300'); // share capped at 100%
    eq(c.credit, '300');
    eq(c.excess, '700');
  });
});

describe('ภ.ง.ด.90 lines carry foreign figures to the right line', () => {
  it('maps every foreign field and the interest/dividend split by value', () => {
    const main = computeTax({
      table,
      otherIncome: [{ id: 's', section: '40(1)', amount: '600000' }],
      deductions: [],
      foreign: { gainTHB: '1000', dividendGrossTHB: '2000', dividendWhtTHB: '300', interestTHB: '4000' },
    });
    const foreign = {
      remittedTHB: '11000',
      principalTHB: '5000.50',
      pre2024THB: '600',
      exemptIncomeTHB: '70',
      dividendWhtTHB: '300',
    };
    const lines = pnd90Lines({ main, foreign } as unknown as TaxYearResult);
    const v = Object.fromEntries(lines.map((l) => [l.key, l.amount]));
    expect(v).toMatchObject({
      remitted: '11000',
      principal: '5000.5',
      pre2024: '600',
      gain: '1000',
      dividend: '2000',
      interest: '4000',
      exempt: '70',
      usTax: '300',
      assessable: '607000',
    });
  });
});

describe('allocator rules at their edges', () => {
  const move = (id: string, date: string, kind: CashMovement['kind'], usd: string, extra: Partial<CashMovement> = {}) =>
    ({ id, date, kind, amountUSD: usd, isRemittanceToThailand: kind === 'USD_TO_THB', source: 'MANUAL', ...extra }) as CashMovement;
  const sale = (id: string, date: string, gainUSD: string, gainTHB: string) =>
    ({
      sellTxId: id, lotId: `lot-${id}`, market: 'OFFSHORE', symbol: 'AAPL', currency: 'USD', sellDate: date,
      openDate: '2024-01-10', units: '1', proceedsCcy: '0', proceedsTHB: '0', costCcy: '0', costTHB: '0',
      gainCcy: gainUSD, gainTHB, fxComponentTHB: '0', priceComponentTHB: gainTHB, method: 'FIFO',
    }) as RealizedMatch;
  const div = (id: string, payDate: string, gross: string, wht: string): Dividend => ({
    id, symbol: 'KO', payDate, grossUSD: gross, whtUSD: wht, whtRate: '0.15',
    netUSD: new Decimal(gross).minus(wht).toFixed(),
  });
  const run = (p: Partial<AllocatorInput>) =>
    allocate({ movements: [], matches: [], dividends: [], policy: 'PRE2024_FIRST_THEN_PRINCIPAL', ...p });
  const kinds = (r: ReturnType<typeof allocate>) => r.allocations[0]!.parts.map((x) => [x.kind, x.usd, x.exempt]);

  it('money sent on 2023-12-31 is pre-2024; on 2024-01-01 it is principal', () => {
    const r = run({ movements: [move('a', '2023-12-31', 'THB_TO_USD', '10'), move('b', '2024-01-01', 'THB_TO_USD', '20')] });
    expect(r.pools.map((p) => [p.id, p.inUSD])).toEqual([['PRE2024', '10'], ['PRINCIPAL', '20']]);
  });

  it('residency: 180 days is resident, 179 is not; the remittance year counts too', () => {
    const gainHome = (residentDays: Record<number, number>, homeDate = '2024-09-01') =>
      run({
        movements: [move('home', homeDate, 'USD_TO_THB', '100', { fx: '35' })],
        matches: [sale('s', '2024-06-01', '100', '3000')],
        policy: 'GAINS_FIRST',
        residentDays,
      });
    expect(kinds(gainHome({ 2024: 180 }))).toEqual([['GAIN', '100', undefined]]);
    expect(kinds(gainHome({ 2024: 179 }))).toEqual([['GAIN', '100', 'NON_RESIDENT']]);
    // earned in a resident year, brought in during a year spent mostly abroad
    expect(kinds(gainHome({ 2025: 100 }, '2025-03-01'))).toEqual([['GAIN', '100', 'NON_RESIDENT']]);
    expect(kinds(gainHome({ 2025: 180 }, '2025-03-01'))).toEqual([['GAIN', '100', undefined]]);
  });

  it('same day: money in first, then losses, then money out', () => {
    // the gain of 09-01 is usable by the transfer of 09-01
    const sameDayGain = run({
      movements: [move('home', '2024-09-01', 'USD_TO_THB', '50', { fx: '35' })],
      matches: [sale('s', '2024-09-01', '50', '1500')],
      policy: 'GAINS_FIRST',
    });
    expect(kinds(sameDayGain)).toEqual([['GAIN', '50', undefined]]);
    // a loss of the same day has already shrunk the principal: 1,000 − 300 leaves 700 for a 1,000 transfer
    const sameDayLoss = run({
      movements: [move('in', '2024-02-01', 'THB_TO_USD', '1000'), move('home', '2024-09-01', 'USD_TO_THB', '1000', { fx: '35' })],
      matches: [sale('l', '2024-09-01', '-300', '-9000')],
    });
    eq(sameDayLoss.allocations[0]!.shortfallUSD, '300');
  });

  it('oldest income year is used first within a kind', () => {
    const r = run({
      movements: [move('home', '2025-12-01', 'USD_TO_THB', '50', { fx: '35' })],
      dividends: [div('d25', '2025-03-01', '100', '15'), div('d24', '2024-03-01', '100', '15')],
    });
    expect(r.allocations[0]!.parts.map((p) => [p.poolId, p.usd])).toEqual([['DIV_2024', '50']]);
  });

  it('only a USD→THB transfer marked as brought into Thailand is income', () => {
    const r = run({
      movements: [
        move('in', '2024-02-01', 'THB_TO_USD', '100'),
        move('kept', '2024-09-01', 'USD_TO_THB', '40', { isRemittanceToThailand: false }),
      ],
    });
    expect(r.allocations[0]).toMatchObject({ remittance: false });
    expect(r.allocations[0]!.parts[0]!.exempt).toBe('NOT_REMITTED');
    expect(r.byYear).toEqual([]);
  });

  it('unmatched sales of Thai-market shares never become foreign gain', () => {
    const r = run({
      unmatched: [
        { txId: 'u', sellDate: '2024-06-01', market: 'TH', symbol: 'PTT', units: '1', proceedsCcy: '100', proceedsTHB: '100' },
      ],
    });
    expect(r.pools).toEqual([]);
  });
});
