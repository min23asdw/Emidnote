import { D, type Dec, ZERO, str } from '@/domain/decimal';
import type { DecStr } from '../types';
import type { TaxTable } from './brackets';
import { computeTax, type ForeignIncome } from './income';
import type { Deduction, OtherIncome, TaxSettings, ThaiCreditRate, ThaiDividend, ThaiDividendOption } from './types';

/**
 * Dividends from Thai (SET) companies for a Thai-resident individual: assessable income ม.40(4)(ข), taxed in the year
 * they are paid (no remittance logic, never through allocator.ts).
 *
 * - 10% is withheld at source (ม.50(2)).
 * - Option per tax year, for ALL Thai dividends of the year: FINAL (ม.48(3), the 10% is the final tax) or INCLUDE
 *   (gross + the dividend tax credit of ม.47 ทวิ go into ภ.ง.ด.90, no expense deduction; the credit and the 10% are
 *   both subtracted from the tax due, so it can end in a refund).
 * - Credit = gross × t ÷ (100 − t), t = the corporate tax rate the company paid.
 */

export const THAI_CREDIT_RATES: readonly ThaiCreditRate[] = ['30', '25', '23', '20', '0'];
export const DEFAULT_THAI_CREDIT_RATE: ThaiCreditRate = '20';
export const THAI_WHT_RATE = '0.1';
/** Id of the income row that stands for the Thai dividends in the year's computation. */
export const THAI_INCOME_ID = 'thai-dividend';

const pos = (v: DecStr | undefined): Dec => D.max(new D(v || 0), 0);

/** The 10% withheld at source, as the form's default. Exact; rounding is for display. */
export const defaultThaiWht = (gross: DecStr): DecStr => str(pos(gross).mul(THAI_WHT_RATE));

/** Dividend tax credit of one payment (ม.47 ทวิ), exact: 30 → 3/7, 25 → 1/3, 23 → 23/77, 20 → 1/4, 0 → none. */
export function thaiCredit(gross: DecStr, rate: ThaiCreditRate): DecStr {
  const t = new D(rate);
  if (t.lte(0)) return '0';
  return str(pos(gross).mul(t).div(new D(100).minus(t)));
}

export interface ThaiYearTotals {
  count: number;
  grossTHB: DecStr;
  whtTHB: DecStr;
  creditTHB: DecStr;
  /** gross + credit: what INCLUDE adds to assessable income. */
  assessableTHB: DecStr;
}

/** Dividends paid in `year` (by payDate), summed; the credit is worked out per payment from its own rate. */
export function thaiYearTotals(dividends: readonly ThaiDividend[], year: number): ThaiYearTotals {
  const rows = dividends.filter((d) => d.payDate.startsWith(`${year}-`));
  const gross = rows.reduce((s, d) => s.plus(pos(d.grossTHB)), ZERO);
  const wht = rows.reduce((s, d) => s.plus(pos(d.whtTHB)), ZERO);
  const credit = rows.reduce((s, d) => s.plus(thaiCredit(d.grossTHB, d.creditRate)), ZERO);
  return {
    count: rows.length,
    grossTHB: str(gross),
    whtTHB: str(wht),
    creditTHB: str(credit),
    assessableTHB: str(gross.plus(credit)),
  };
}

/**
 * The year's income rows with the Thai dividends added as 40(4): amount = gross + credit (no expense is claimed for
 * 40(4)), tax withheld = WHT + credit, so both are subtracted from the tax due. Returns a new array.
 */
export function withThaiIncome(otherIncome: readonly OtherIncome[], totals: ThaiYearTotals): OtherIncome[] {
  if (totals.count === 0) return [...otherIncome];
  const row: OtherIncome = {
    id: THAI_INCOME_ID,
    section: '40(4)',
    amount: totals.assessableTHB,
    whtPaid: str(new D(totals.whtTHB).plus(totals.creditTHB)),
  };
  return [...otherIncome, row];
}

export interface ThaiComparison {
  /** Tax payable (negative = refund) when the dividends stay out of ภ.ง.ด.90. */
  payableFinal: DecStr;
  /** The same with the dividends, credit and WHT in the return. */
  payableInclude: DecStr;
  /** Extra tax from the added income (progressive brackets) before any credit. */
  deltaTax: DecStr;
  /** INCLUDE − FINAL: negative = INCLUDE pays less (a refund of credit + WHT beyond the added tax). */
  extraIfInclude: DecStr;
  /** The cheaper option; FINAL on a tie (nothing to file). */
  recommended: ThaiDividendOption;
}

export interface ThaiCompareInput {
  table: TaxTable;
  otherIncome: readonly OtherIncome[];
  deductions: readonly Deduction[];
  foreign: ForeignIncome;
  gainSection?: TaxSettings['gainSection'];
  totals: ThaiYearTotals;
}

/** Both options on the same year, so the cheaper one can be recommended. */
export function compareThaiOptions(input: ThaiCompareInput): ThaiComparison {
  const base = {
    table: input.table,
    deductions: input.deductions,
    foreign: input.foreign,
    ...(input.gainSection ? { gainSection: input.gainSection } : {}),
  };
  const final = computeTax({ ...base, otherIncome: input.otherIncome });
  const include = computeTax({ ...base, otherIncome: withThaiIncome(input.otherIncome, input.totals) });
  const extra = new D(include.payable).minus(final.payable);
  return {
    payableFinal: final.payable,
    payableInclude: include.payable,
    deltaTax: str(new D(include.tax).minus(final.tax)),
    extraIfInclude: str(extra),
    recommended: extra.lt(0) ? 'INCLUDE' : 'FINAL',
  };
}

/** What the year's return carries from the Thai dividends under the chosen option. */
export interface ThaiYearResult {
  option: ThaiDividendOption;
  totals: ThaiYearTotals;
  comparison: ThaiComparison;
  /** Gross + credit added to the return: 0 under FINAL. */
  includedIncomeTHB: DecStr;
  /** Credit and 10% WHT subtracted in the return: 0 under FINAL. */
  includedCreditTHB: DecStr;
  includedWhtTHB: DecStr;
}

/** The year's other income as the return counts it: with the Thai dividend row under INCLUDE, as entered under FINAL. */
export function returnIncome(otherIncome: readonly OtherIncome[], thai: ThaiYearResult): OtherIncome[] {
  return thai.option === 'INCLUDE' ? withThaiIncome(otherIncome, thai.totals) : [...otherIncome];
}

export function thaiYearResult(
  option: ThaiDividendOption,
  totals: ThaiYearTotals,
  comparison: ThaiComparison,
): ThaiYearResult {
  const include = option === 'INCLUDE' && totals.count > 0;
  return {
    option,
    totals,
    comparison,
    includedIncomeTHB: include ? totals.grossTHB : '0',
    includedCreditTHB: include ? totals.creditTHB : '0',
    includedWhtTHB: include ? totals.whtTHB : '0',
  };
}
