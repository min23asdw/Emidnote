import { describe, expect, it } from 'vitest';
import Decimal from 'decimal.js';
import fc from 'fast-check';
import {
  bracketBreakdown,
  deltaTax,
  marginalCurve,
  marginalRate,
  progressiveTax,
  roomInBracket,
  taxTable,
  TAX_TABLES,
} from '@/domain/tax/brackets';
import { foreignTaxCredit, whtRateOf } from '@/domain/tax/ftc';
import { baseNetUnfloored, computeTax, NO_FOREIGN } from '@/domain/tax/income';
import type { OtherIncome } from '@/domain/tax/types';

const eq = (a: string, b: string) => expect(new Decimal(a).eq(b), `${a} = ${b}`).toBe(true);
const { table } = taxTable(2025);
const B = table.brackets;

describe('tax tables', () => {
  it('bundles 2024–2026 with the same 8 brackets', () => {
    expect(TAX_TABLES.map((t) => t.year)).toEqual([2024, 2025, 2026]);
    for (const t of TAX_TABLES) expect(t.brackets).toHaveLength(8);
  });
  it('borrows the nearest table for an unknown year and says so', () => {
    expect(taxTable(2025).assumed).toBe(false);
    expect(taxTable(2030)).toMatchObject({ assumed: true, table: { year: 2030 } });
    expect(taxTable(2020)).toMatchObject({ assumed: true, table: { year: 2020 } });
  });
  it('keeps filing deadlines as config (spec §7.1)', () => {
    expect(taxTable(2025).table.filing).toMatchObject({ paper: '2026-03-31', online: '2026-04-08' });
    expect(taxTable(2026).table.filing.online).toBeNull();
  });
});

describe('progressive tax (spec §7.2)', () => {
  it.each([
    ['0', '0'],
    ['150000', '0'],
    ['300000', '7500'],
    ['500000', '27500'],
    ['750000', '65000'],
    ['1000000', '115000'],
    ['2000000', '365000'],
    ['5000000', '1265000'], // the reference example of spec §12
    ['6000000', '1615000'],
    ['-5000', '0'],
  ])('net %s → tax %s', (net, tax) => eq(progressiveTax(net, B), tax));

  it('breakdown slices add up to the income and the tax', () => {
    const slices = bracketBreakdown('431000', B);
    eq(slices.reduce((s, b) => s.plus(b.taxed), new Decimal(0)).toFixed(), '431000');
    eq(slices.reduce((s, b) => s.plus(b.tax), new Decimal(0)).toFixed(), '20600');
  });

  it('marginal rate and room to the next bracket', () => {
    expect(marginalRate('100000', B)).toBe('0');
    expect(marginalRate('300000', B)).toBe('0.10'); // the next baht is in the 10% bracket
    expect(marginalRate('9000000', B)).toBe('0.35');
    eq(roomInBracket('100000', B)!, '50000');
    eq(roomInBracket('-20000', B)!, '170000'); // unused deductions absorb income first
    expect(roomInBracket('9000000', B)).toBeNull();
  });

  it('ΔTax and the exact marginal curve through bracket edges', () => {
    eq(deltaTax('431000', '100000', B), '11550'); // 69,000 × 10% + 31,000 × 15%
    const curve = marginalCurve('100000', '500000', B);
    expect(curve.map((p) => p.extra)).toEqual(['0', '50000', '200000', '400000', '500000']);
    eq(curve[2]!.deltaTax, '7500');
    eq(curve[4]!.deltaTax, '42500'); // tax(600,000) = 42,500
  });

  it('is monotone and convex (fast-check)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 8_000_000 }), fc.integer({ min: 1, max: 2_000_000 }), (a, d) => {
        const t0 = new Decimal(progressiveTax(String(a), B));
        const t1 = new Decimal(progressiveTax(String(a + d), B));
        const t2 = new Decimal(progressiveTax(String(a + 2 * d), B));
        return t1.gte(t0) && t2.minus(t1).gte(t1.minus(t0));
      }),
    );
  });
});

describe('foreign tax credit (spec §7.4)', () => {
  it('credit = min(paid, income share × Thai tax)', () => {
    const c = foreignTaxCredit({
      foreignTaxTHB: '1500',
      foreignIncomeTHB: '10000',
      totalIncomeTHB: '610000',
      thaiTaxTHB: '21600',
    });
    expect(new Decimal(c.limit).toFixed(2)).toBe('354.10');
    eq(c.credit, c.limit);
    expect(new Decimal(c.excess).toFixed(2)).toBe('1145.90');
  });
  it('the whole withholding when the limit is higher, nothing without income', () => {
    const c = foreignTaxCredit({
      foreignTaxTHB: '150',
      foreignIncomeTHB: '1000',
      totalIncomeTHB: '1000',
      thaiTaxTHB: '300',
    });
    eq(c.credit, '150');
    eq(c.excess, '0');
    eq(
      foreignTaxCredit({ foreignTaxTHB: '10', foreignIncomeTHB: '0', totalIncomeTHB: '0', thaiTaxTHB: '0' }).limit,
      '0',
    );
  });
  it('withholding rate', () => {
    eq(whtRateOf('100', '15'), '0.15');
    expect(whtRateOf('0', '0')).toBe('0');
  });
});

describe('computeTax (spec §7.2 + §7.4)', () => {
  const salary: OtherIncome[] = [{ id: 's', section: '40(1)', amount: '600000', whtPaid: '15000' }];
  const sso = [{ id: 'd', code: 'SSO', label: 'ประกันสังคม', amount: '9000' }];

  it('salary only: 50% expense capped at 100,000, personal 60,000', () => {
    const r = computeTax({ table, otherIncome: salary, deductions: sso, foreign: NO_FOREIGN });
    eq(r.expenses, '100000');
    eq(r.deductions, '69000');
    eq(r.netIncome, '431000');
    eq(r.tax, '20600');
    eq(r.payable, '5600');
    eq(r.foreignDeltaTax, '0');
    expect(r.marginalRate).toBe('0.10');
    expect(r.section48_2Check).toBe(false);
  });

  it('with a remitted gain and dividend: marginal impact and the credit', () => {
    const r = computeTax({
      table,
      otherIncome: salary,
      deductions: sso,
      foreign: { gainTHB: '100000', dividendGrossTHB: '10000', dividendWhtTHB: '1500', interestTHB: '0' },
    });
    eq(r.assessable.total, '710000');
    eq(r.netIncome, '541000');
    eq(r.tax, '33650'); // 27,500 + 41,000 × 15%
    eq(r.foreignDeltaTax, '13050');
    // limit = 10,000 / 710,000 × 33,650
    expect(new Decimal(r.ftc.credit).toFixed(2)).toBe('473.94');
    expect(new Decimal(r.payable).toFixed(2)).toBe('18176.06');
  });

  it('40(5)–(8) expenses up to the income, and the 48(2) check with gains as 40(8)', () => {
    const other: OtherIncome[] = [{ id: 'r', section: '40(5)', amount: '200000', expense: '500000' }];
    const r = computeTax({
      table,
      otherIncome: other,
      deductions: [],
      gainSection: '40(8)',
      foreign: { ...NO_FOREIGN, gainTHB: '900000' },
    });
    eq(r.expenses, '200000');
    expect(r.section48_2Check).toBe(true);
    expect(
      computeTax({ table, otherIncome: other, deductions: [], foreign: { ...NO_FOREIGN, gainTHB: '900000' } })
        .section48_2Check,
    ).toBe(false);
  });

  it('no income: rates are 0, base can be negative', () => {
    const r = computeTax({ table, otherIncome: [], deductions: [], foreign: NO_FOREIGN });
    eq(r.tax, '0');
    expect(r.effectiveRate).toBe('0');
    eq(baseNetUnfloored(table, [], []), '-60000');
    eq(baseNetUnfloored(table, salary, sso), '431000');
  });

  it('review fixes: marginal curve keeps a negative base; withholding only on 40(1)/(2)/(4)', () => {
    // 200,000 of allowances unused: the first 200,000 of foreign income is free
    const curve = marginalCurve('-200000', '500000', B);
    expect(curve.map((p) => p.extra)).toEqual(['0', '350000', '500000']);
    eq(curve[1]!.deltaTax, '0');
    eq(curve[2]!.deltaTax, '7500'); // tax(300,000)
    const r = computeTax({
      table,
      otherIncome: [{ id: 'x', section: '40(5)', amount: '100000', whtPaid: '5000' }],
      deductions: [],
      foreign: NO_FOREIGN,
    });
    eq(r.whtPaid, '0');
  });
});
