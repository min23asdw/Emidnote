import { describe, expect, it } from 'vitest';
import Decimal from 'decimal.js';
import { taxTable } from '@/domain/tax/brackets';
import { NO_FOREIGN } from '@/domain/tax/income';
import { buildTaxModel } from '@/domain/tax/model';
import { pnd90Lines } from '@/domain/tax/pnd90';
import {
  compareThaiOptions,
  defaultThaiWht,
  returnIncome,
  thaiCredit,
  thaiYearResult,
  thaiYearTotals,
  withThaiIncome,
} from '@/domain/tax/thaiDividends';
import { DEFAULT_TAX_SETTINGS, type OtherIncome, type TaxYear, type ThaiDividend } from '@/domain/tax/types';
import { tx } from './domain.helpers';

const eq = (a: string | undefined, b: string) => expect(new Decimal(a ?? 'NaN').eq(b), `${a} = ${b}`).toBe(true);
const { table } = taxTable(2025);

const div = (over: Partial<ThaiDividend> = {}): ThaiDividend => ({
  id: 'd1',
  symbol: 'PTT',
  payDate: '2025-05-10',
  grossTHB: '10000',
  whtTHB: '1000',
  creditRate: '20',
  source: 'MANUAL',
  ...over,
});
const salary = (amount: string): OtherIncome[] => [{ id: 's', section: '40(1)', amount }];
const compare = (dividends: ThaiDividend[], otherIncome: OtherIncome[]) =>
  compareThaiOptions({
    table,
    otherIncome,
    deductions: [],
    foreign: NO_FOREIGN,
    totals: thaiYearTotals(dividends, 2025),
  });

describe('Thai dividend credit (ม.47 ทวิ)', () => {
  it('credit = gross x t/(100-t) for each corporate rate', () => {
    eq(thaiCredit('10000', '20'), '2500'); // 1/4
    eq(thaiCredit('7000', '30'), '3000'); // 3/7
    eq(thaiCredit('9000', '25'), '3000'); // 1/3
    eq(thaiCredit('7700', '23'), '2300'); // 23/77
    eq(thaiCredit('10000', '0'), '0');
  });

  it('prefills the 10% withholding', () => {
    eq(defaultThaiWht('10000'), '1000');
    eq(defaultThaiWht('333.33'), '33.333');
  });

  it('gross 10,000, WHT 1,000, rate 20 gives credit 2,500 and assessable 12,500', () => {
    const t = thaiYearTotals([div()], 2025);
    expect([t.count, t.grossTHB, t.whtTHB, t.creditTHB, t.assessableTHB]).toEqual([
      1,
      '10000',
      '1000',
      '2500',
      '12500',
    ]);
  });

  it('sums per payment with each payment own rate, and only the year of payDate', () => {
    const t = thaiYearTotals(
      [
        div(),
        div({ id: 'd2', grossTHB: '7000', whtTHB: '700', creditRate: '30' }),
        div({ id: 'd3', grossTHB: '5000', whtTHB: '500', creditRate: '0' }),
        div({ id: 'd4', payDate: '2024-12-31' }),
      ],
      2025,
    );
    expect([t.count, t.grossTHB, t.whtTHB, t.creditTHB]).toEqual([3, '22000', '2200', '5500']);
  });

  it('adds nothing when there are no dividends, and never mutates the input', () => {
    const other = salary('100000');
    expect(withThaiIncome(other, thaiYearTotals([], 2025))).toEqual(other);
    const out = withThaiIncome(other, thaiYearTotals([div()], 2025));
    expect(other).toHaveLength(1);
    expect(out).toHaveLength(2);
    expect(out[1]).toMatchObject({ section: '40(4)', amount: '12500', whtPaid: '3500' });
  });

  it('returnIncome adds the Thai row only under INCLUDE', () => {
    const other = salary('100000');
    const totals = thaiYearTotals([div()], 2025);
    const cmp = compare([div()], other);
    expect(returnIncome(other, thaiYearResult('FINAL', totals, cmp))).toEqual(other);
    const inc = returnIncome(other, thaiYearResult('INCLUDE', totals, cmp));
    expect(inc).toHaveLength(2);
    expect(inc[1]).toMatchObject({ amount: '12500', whtPaid: '3500' });
    expect(other).toHaveLength(1);
  });
});

describe('FINAL vs INCLUDE', () => {
  it('low bracket (no other income): INCLUDE refunds credit + WHT, so it wins', () => {
    const c = compare([div()], []);
    eq(c.payableFinal, '0');
    eq(c.deltaTax, '0'); // 12,500 sits under the 60,000 allowance
    eq(c.payableInclude, '-3500'); // 0 - 2,500 credit - 1,000 WHT
    eq(c.extraIfInclude, '-3500');
    expect(c.recommended).toBe('INCLUDE');
  });

  it('25% bracket: added tax 3,125 < 3,500, INCLUDE still wins by 375', () => {
    // 1,200,000 - 100,000 expense - 60,000 allowance = 1,040,000 net, 25% marginal
    const c = compare([div()], salary('1200000'));
    eq(c.deltaTax, '3125');
    eq(c.extraIfInclude, '-375');
    expect(c.recommended).toBe('INCLUDE');
  });

  it('30% bracket: added tax 3,750 > 3,500, FINAL wins by 250', () => {
    const c = compare([div()], salary('5000000'));
    eq(c.deltaTax, '3750');
    eq(c.extraIfInclude, '250');
    expect(c.recommended).toBe('FINAL');
  });

  it('rate 0 gives no credit: only the 1,000 WHT comes back in a low bracket', () => {
    const c = compare([div({ creditRate: '0' })], []);
    eq(c.extraIfInclude, '-1000');
    expect(c.recommended).toBe('INCLUDE');
  });

  it('is all-or-nothing: one option for every dividend of the year', () => {
    const both = [div(), div({ id: 'd2', grossTHB: '7000', whtTHB: '700', creditRate: '30' })];
    const c = compare(both, salary('5000000'));
    // one comparison on the summed 17,000 + 5,500 credit = 22,500 at 30%
    eq(c.deltaTax, '6750');
    eq(c.extraIfInclude, '-450'); // 6,750 - 5,500 - 1,700 = -450
    expect(c.recommended).toBe('INCLUDE');
  });

  it('editing the WHT moves INCLUDE by exactly that amount and leaves the credit alone', () => {
    const a = compare([div({ whtTHB: '1000' })], []);
    const b = compare([div({ whtTHB: '500' })], []);
    eq(new Decimal(b.extraIfInclude).minus(a.extraIfInclude).toFixed(), '500');
    eq(thaiYearTotals([div({ whtTHB: '500' })], 2025).creditTHB, '2500');
  });

  it('with no dividends the choice is FINAL (nothing to file)', () => {
    expect(compare([], salary('5000000')).recommended).toBe('FINAL');
  });
});

describe('Thai dividends in the tax model', () => {
  const year = (option?: TaxYear['thaiDividendOption']): TaxYear => ({
    year: 2025,
    otherIncome: salary('1200000'),
    deductions: [],
    ...(option ? { thaiDividendOption: option } : {}),
  });
  const run = (option?: TaxYear['thaiDividendOption'], thaiDividends: ThaiDividend[] = [div()]) =>
    buildTaxModel({
      transactions: [],
      movements: [],
      dividends: [],
      thaiDividends,
      taxYears: [year(option)],
      settings: DEFAULT_TAX_SETTINGS,
      draftTwoYear: false,
      today: '2025-12-31',
    });
  const y2025 = (m: ReturnType<typeof run>) => m.years.find((y) => y.year === 2025)!;

  it('FINAL (the default) leaves the return untouched', () => {
    const r = y2025(run());
    eq(r.main.assessable.total, '1200000');
    eq(r.main.whtPaid, '0');
    expect(r.thai.option).toBe('FINAL');
    eq(r.thai.includedIncomeTHB, '0');
  });

  it('INCLUDE adds gross + credit, subtracts credit and WHT, and bypasses the allocator', () => {
    const m = run('INCLUDE');
    const r = y2025(m);
    eq(r.main.assessable.total, '1212500');
    eq(r.main.expenses, '100000'); // no expense for 40(4)
    eq(r.main.whtPaid, '3500');
    // 12,500 more net income at 25% adds 3,125 tax; 3,500 is subtracted: 375 less than FINAL
    eq(new Decimal(r.main.payable).minus(y2025(run('FINAL')).main.payable).toFixed(), '-375');
    expect(r.foreign).toBeNull();
    expect(m.allocation.byYear).toHaveLength(0);
  });

  it('shows a year that only has Thai dividends', () => {
    const m = run(undefined, [div({ payDate: '2026-02-01' })]);
    expect(m.years.map((y) => y.year)).toContain(2026);
  });

  it('pnd90 lines split the Thai dividend from other income', () => {
    const lines = pnd90Lines(y2025(run('INCLUDE')));
    const at = (k: string) => lines.find((l) => l.key === k)!.amount;
    eq(at('other'), '1200000');
    eq(at('thaiDividend'), '12500'); // gross 10,000 + credit 2,500
    // the income lines add up to the assessable total
    eq(new Decimal(at('other')).plus(at('thaiDividend')).toFixed(), at('assessable'));
    eq(at('thaiCredit'), '2500');
    eq(at('thaiWht'), '1000');
    eq(at('whtPaid'), '0');
    eq(at('assessable'), '1212500');
    // the chain: tax - credits - all WHT = payable
    const sum = new Decimal(at('tax'))
      .minus(at('credit'))
      .minus(at('whtPaid'))
      .minus(at('thaiCredit'))
      .minus(at('thaiWht'));
    eq(sum.toFixed(), at('payable'));
  });

  it('knows the first year of a Thai-market trade', () => {
    const th = tx({ date: '2024-03-01', type: 'BUY', units: '100', gross: ['1000.00', '1000.00'] });
    const m = buildTaxModel({
      transactions: [{ ...th, market: 'TH' }],
      movements: [],
      dividends: [],
      taxYears: [],
      settings: DEFAULT_TAX_SETTINGS,
      draftTwoYear: false,
      today: '2025-12-31',
    });
    expect(m.firstThaiTradeYear).toBe(2024);
    expect(run().firstThaiTradeYear).toBeNull();
  });
});
