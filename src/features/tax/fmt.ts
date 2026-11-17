import Decimal from 'decimal.js';
import { formatDec } from '@/lib/format';
import type { DecStr } from '@/domain/types';
import type { TaxYear } from '@/domain/tax/types';

/** Money and year text for the Tax page and the tax pack (no React here: the pack is built in a worker). */

/** "-฿1,234.00", not "฿-1,234.00" (audit): the sign goes before the currency symbol. */
const money = (symbol: string, v: DecStr | null | undefined, places = 2): string => {
  const text = formatDec(v, places);
  return text.startsWith('-') ? `-${symbol}${text.slice(1)}` : `${symbol}${text}`;
};
export const thb = (v: DecStr | null | undefined): string => money('฿', v);
/** Whole baht, for bracket edges where the satang only add width ("฿150,000"). */
export const thb0 = (v: DecStr | null | undefined): string => money('฿', v, 0);
export const usd = (v: DecStr | null | undefined): string => money('$', v);
export const pct = (v: DecStr | null | undefined, places = 1): string =>
  v === null || v === undefined ? '–' : `${new Decimal(v).mul(100).toFixed(places)}%`;
/** Buddhist-era year in Thai, Gregorian in English (spec §3 TaxYear). */
export const yearLabel = (y: number, locale: 'th' | 'en'): string => (locale === 'th' ? `${y + 543}` : `${y}`);
/** What a decimal text box lets through while typing ("", ".", "5." included). */
export const DEC = /^\d*(\.\d*)?$/;
/** A complete number: what DEC lets through while typing ("", ".", "5.") is not. */
export const NUM = /^\d+(\.\d+)?$/;
/** An exchange rate to 4 places, a dash when there is none. */
export const fxText = (v: string | null): string => (v ? formatDec(v, 4) : '–');
/** The year's other income (salary and the like), summed; a row still being typed counts as 0. */
export const otherIncomeTotal = (record: Pick<TaxYear, 'otherIncome'>): Decimal =>
  record.otherIncome.reduce((sum, o) => sum.plus(o.amount || 0), new Decimal(0));
