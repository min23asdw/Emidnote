import Decimal from 'decimal.js';
import type { DecStr, ISODate } from '@/domain/types';

/** Group digits without going through float (spec §5: round only for display). */
export function formatDec(value: DecStr | null | undefined, places = 2): string {
  if (value === null || value === undefined || value === '') return '–';
  const fixed = new Decimal(value).toFixed(places);
  const [int = '0', frac] = fixed.split('.');
  const sign = int.startsWith('-') ? '-' : '';
  const grouped = int.replace('-', '').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${sign}${grouped}${frac ? `.${frac}` : ''}`;
}

/** "26 มิ.ย. 2569" (Buddhist era) or "26 Jun 2026" (spec §10.4). */
export function formatDate(iso: ISODate | undefined, locale: 'th' | 'en'): string {
  if (!iso) return '–';
  const d = new Date(`${iso}T00:00:00Z`);
  const tag = locale === 'th' ? 'th-TH-u-ca-buddhist' : 'en-GB';
  return new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d);
}
