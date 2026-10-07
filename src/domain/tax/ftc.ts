import Decimal from 'decimal.js';
import type { DecStr } from '../types';

/** Foreign tax credit for US dividend withholding (spec §7.4). */

const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export interface ForeignTaxCredit {
  /** (foreign income ÷ all assessable income) × Thai tax — the ceiling from the RD's DTA guide. */
  limit: DecStr;
  /** min(foreign tax paid, limit). */
  credit: DecStr;
  /** Foreign tax that cannot be credited this year. */
  excess: DecStr;
}

/**
 * `creditLimit = (income from the treaty country / income from every source) × Thai tax`, `credit = min(paid, limit)`.
 * Amounts in THB. With no income at all the limit is 0.
 */
export function foreignTaxCredit(input: {
  foreignTaxTHB: DecStr;
  foreignIncomeTHB: DecStr;
  totalIncomeTHB: DecStr;
  thaiTaxTHB: DecStr;
}): ForeignTaxCredit {
  const total = new D(input.totalIncomeTHB);
  const paid = D.max(new D(input.foreignTaxTHB), 0);
  const limit = total.lte(0)
    ? new D(0)
    : D.max(0, D.min(new D(input.foreignIncomeTHB), total).div(total).mul(input.thaiTaxTHB));
  const credit = D.min(paid, limit);
  return { limit: limit.toFixed(), credit: credit.toFixed(), excess: paid.minus(credit).toFixed() };
}

/** US withholding rate of a dividend (0 when gross is 0). */
export function whtRateOf(grossUSD: DecStr, whtUSD: DecStr): DecStr {
  const g = new D(grossUSD);
  return g.isZero() ? '0' : new D(whtUSD).div(g).toFixed();
}
