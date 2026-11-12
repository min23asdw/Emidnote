import Decimal from 'decimal.js';
import { formatDec } from '@/lib/format';
import type { DecStr } from '@/domain/types';

/** Money and year text for the Tax page and the tax pack (no React here: the pack is built in a worker). */

/** "-฿1,234.00", not "฿-1,234.00" (audit): the sign goes before the currency symbol. */
const money = (symbol: string, v: DecStr | null | undefined): string => {
  const text = formatDec(v, 2);
  return text.startsWith('-') ? `-${symbol}${text.slice(1)}` : `${symbol}${text}`;
};
export const thb = (v: DecStr | null | undefined): string => money('฿', v);
/** Whole baht, for bracket edges where the satang only add width ("฿150,000"). */
export const thb0 = (v: DecStr | null | undefined): string => {
  const text = formatDec(v, 0);
  return text.startsWith('-') ? `-฿${text.slice(1)}` : `฿${text}`;
};
export const usd = (v: DecStr | null | undefined): string => money('$', v);
export const pct = (v: DecStr | null | undefined, places = 1): string =>
  v === null || v === undefined ? '–' : `${new Decimal(v).mul(100).toFixed(places)}%`;
/** Buddhist-era year in Thai, Gregorian in English (spec §3 TaxYear). */
export const yearLabel = (y: number, locale: 'th' | 'en'): string => (locale === 'th' ? `${y + 543}` : `${y}`);
