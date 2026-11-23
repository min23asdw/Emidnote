import Decimal from 'decimal.js';
import type { DecStr } from '../types';
import type { TaxYearResult } from './model';

/**
 * The figures for ภ.ง.ด.90 (spec §7.6 item 10), in one place: the Report tab and the tax pack (PDF and Excel) both
 * read these lines, so the pack can never disagree with the page (spec §13 M7: "ตัวเลขตรงกับหน้า Tax 100%").
 *
 * The form is about the whole year, not only money from abroad: the user's own income from step 1 (salary and the
 * like), its expenses and the deductions are listed too, so the tax line can be traced back (user feedback: the tax
 * came from a salary the table did not show).
 */

export const PND90_KEYS = [
  'remitted',
  'principal',
  'pre2024',
  'other',
  'gain',
  'dividend',
  'thaiDividend',
  'interest',
  'exempt',
  'assessable',
  'expenses',
  'deductions',
  'net',
  'tax',
  'usTax',
  'credit',
  'thaiCredit',
  'thaiWht',
  'whtPaid',
  'payable',
] as const;
export type Pnd90Key = (typeof PND90_KEYS)[number];

export interface Pnd90Line {
  key: Pnd90Key;
  /** THB. */
  amount: DecStr;
}

export function pnd90Lines(result: TaxYearResult): Pnd90Line[] {
  const f = result.foreign;
  const m = result.main;
  // Thai dividends under INCLUDE are inside main as one 40(4) row (gross + credit) with credit + WHT as tax withheld;
  // the lines show them apart, so "other" and "whtPaid" stay the user's own figures.
  const th = result.thai;
  const thaiIncome = new Decimal(th?.includedIncomeTHB ?? 0);
  const thaiCredit = new Decimal(th?.includedCreditTHB ?? 0);
  const thaiWht = new Decimal(th?.includedWhtTHB ?? 0);
  const amounts: Record<Pnd90Key, DecStr> = {
    remitted: f?.remittedTHB ?? '0',
    principal: f ? new Decimal(f.principalTHB).toFixed() : '0',
    pre2024: f?.pre2024THB ?? '0',
    other: new Decimal(m.assessable.other).minus(thaiIncome).minus(thaiCredit).toFixed(),
    gain: m.assessable.gain,
    dividend: m.assessable.dividend,
    // As the form asks it: the dividend plus its credit (ม.47 ทวิ), so the income lines add up to the assessable total.
    thaiDividend: thaiIncome.plus(thaiCredit).toFixed(),
    interest: m.assessable.interest,
    exempt: f?.exemptIncomeTHB ?? '0',
    assessable: m.assessable.total,
    expenses: m.expenses,
    deductions: m.deductions,
    net: m.netIncome,
    tax: m.tax,
    usTax: f?.dividendWhtTHB ?? '0',
    credit: m.ftc.credit,
    thaiCredit: thaiCredit.toFixed(),
    thaiWht: thaiWht.toFixed(),
    whtPaid: new Decimal(m.whtPaid).minus(thaiCredit).minus(thaiWht).toFixed(),
    payable: m.payable,
  };
  // The Thai lines appear only when the year includes Thai dividends, so other years print as before.
  const hidden: readonly Pnd90Key[] = thaiIncome.gt(0) ? [] : ['thaiDividend', 'thaiCredit', 'thaiWht'];
  return PND90_KEYS.filter((key) => !hidden.includes(key)).map((key) => ({ key, amount: amounts[key] }));
}
