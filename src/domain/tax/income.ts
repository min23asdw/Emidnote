import { D, type Dec, ZERO, str } from '@/domain/decimal';
import type { DecStr } from '../types';
import { bracketBreakdown, marginalRate, progressiveTax, type BracketSlice, type TaxTable } from './brackets';
import { foreignTaxCredit, type ForeignTaxCredit } from './ftc';
import type { Deduction, OtherIncome, TaxSettings } from './types';

/** One year's personal income tax with foreign income brought in (spec §7.2, §7.4). */

const pos = (v: DecStr | undefined): Dec => D.max(new D(v || 0), 0);

/** Sections where the year form records Thai tax withheld (salary, fees, interest/dividends in Thailand). */
export const WITHHELD: readonly OtherIncome['section'][] = ['40(1)', '40(2)', '40(4)'];
/** Sections whose expenses the user claims; their income also feeds the section 48(2) check. */
const CLAIMED_EXPENSE_SECTIONS: readonly OtherIncome['section'][] = ['40(5)', '40(6)', '40(7)', '40(8)'];

export interface ForeignIncome {
  gainTHB: DecStr;
  dividendGrossTHB: DecStr;
  dividendWhtTHB: DecStr;
  interestTHB: DecStr;
}

export const NO_FOREIGN: ForeignIncome = { gainTHB: '0', dividendGrossTHB: '0', dividendWhtTHB: '0', interestTHB: '0' };

export interface TaxInput {
  table: TaxTable;
  otherIncome: readonly OtherIncome[];
  deductions: readonly Deduction[];
  foreign: ForeignIncome;
  gainSection?: TaxSettings['gainSection'];
}

export interface TaxComputation {
  assessable: { other: DecStr; gain: DecStr; dividend: DecStr; interest: DecStr; total: DecStr };
  expenses: DecStr;
  /** Personal allowance + the user's deductions. */
  deductions: DecStr;
  netIncome: DecStr;
  tax: DecStr;
  /** The same return without any foreign income. */
  taxWithoutForeign: DecStr;
  /** Spec §7.2 marginal impact of the foreign income: tax − taxWithoutForeign. */
  foreignDeltaTax: DecStr;
  ftc: ForeignTaxCredit;
  /** Thai tax already withheld (salary etc.). */
  whtPaid: DecStr;
  /** tax − credit − withheld; negative = refund. */
  payable: DecStr;
  /** tax ÷ assessable income (0–1 as a decimal string). */
  effectiveRate: DecStr;
  marginalRate: DecStr;
  breakdown: BracketSlice[];
  /** Spec §7.2: 40(5)–40(8) above 1,000,000 → compare with 0.5% of assessable income (shown as "check"). */
  section48_2Check: boolean;
}

/** 40(1)+40(2): 50% of the income, at most 100,000 together; 40(5)–(8): what the user claims, up to the income. */
function expensesOf(table: TaxTable, other: readonly OtherIncome[]): Dec {
  const employment = other
    .filter((o) => o.section === '40(1)' || o.section === '40(2)')
    .reduce((s, o) => s.plus(pos(o.amount)), ZERO);
  const standard = D.min(employment.mul(table.employmentExpense.rate), table.employmentExpense.cap);
  const claimed = other
    .filter((o) => CLAIMED_EXPENSE_SECTIONS.includes(o.section))
    .reduce((s, o) => s.plus(D.min(pos(o.expense), pos(o.amount))), ZERO);
  return standard.plus(claimed);
}

function netAndTax(table: TaxTable, assessable: Dec, expenses: Dec, deductions: Dec): { net: Dec; tax: Dec } {
  const net = D.max(assessable.minus(expenses).minus(deductions), 0);
  return { net, tax: new D(progressiveTax(str(net), table.brackets)) };
}

export function computeTax(input: TaxInput): TaxComputation {
  const { table, foreign } = input;
  const other = input.otherIncome.reduce((s, o) => s.plus(pos(o.amount)), ZERO);
  const gain = pos(foreign.gainTHB);
  const dividend = pos(foreign.dividendGrossTHB);
  const interest = pos(foreign.interestTHB);
  const total = other.plus(gain).plus(dividend).plus(interest);
  const expenses = expensesOf(table, input.otherIncome);
  const deductions = input.deductions.reduce((s, d) => s.plus(pos(d.amount)), pos(table.personalAllowance));

  const { net, tax } = netAndTax(table, total, expenses, deductions);
  const without = netAndTax(table, other, expenses, deductions).tax;
  // Only the dividends bore US tax, so they are the treaty-country income in the credit limit (DECISIONS.md).
  const ftc = foreignTaxCredit({
    foreignTaxTHB: foreign.dividendWhtTHB,
    foreignIncomeTHB: str(dividend),
    totalIncomeTHB: str(total),
    thaiTaxTHB: str(tax),
  });
  // Only the sections the form asks withholding for; a value left behind after a section change doesn't count.
  const whtPaid = input.otherIncome
    .filter((o) => WITHHELD.includes(o.section))
    .reduce((s, o) => s.plus(pos(o.whtPaid)), ZERO);
  const section5to8 = input.otherIncome
    .filter((o) => CLAIMED_EXPENSE_SECTIONS.includes(o.section))
    .reduce((s, o) => s.plus(pos(o.amount)), ZERO)
    .plus(input.gainSection === '40(8)' ? gain : ZERO);

  return {
    assessable: {
      other: str(other),
      gain: str(gain),
      dividend: str(dividend),
      interest: str(interest),
      total: str(total),
    },
    expenses: str(expenses),
    deductions: str(deductions),
    netIncome: str(net),
    tax: str(tax),
    taxWithoutForeign: str(without),
    foreignDeltaTax: str(tax.minus(without)),
    ftc,
    whtPaid: str(whtPaid),
    payable: str(tax.minus(ftc.credit).minus(whtPaid)),
    effectiveRate: total.gt(0) ? str(tax.div(total)) : '0',
    marginalRate: marginalRate(str(net), table.brackets),
    breakdown: bracketBreakdown(str(net), table.brackets),
    section48_2Check: section5to8.gt(table.section48_2.threshold),
  };
}

/**
 * Unused deductions also absorb foreign income before any tax is due, so the planner's base can be "negative":
 * assessable − expenses − deductions without the floor at 0.
 */
export function baseNetUnfloored(
  table: TaxTable,
  otherIncome: readonly OtherIncome[],
  deductions: readonly Deduction[],
): DecStr {
  const other = otherIncome.reduce((s, o) => s.plus(pos(o.amount)), ZERO);
  const deds = deductions.reduce((s, d) => s.plus(pos(d.amount)), pos(table.personalAllowance));
  return str(other.minus(expensesOf(table, otherIncome)).minus(deds));
}
