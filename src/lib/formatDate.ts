import type { ISODate } from '@/domain/types';

// Dates only, without decimal.js, so pages that show no money don't load it.

/** "26 มิ.ย. 2569" (Buddhist era) or "26 Jun 2026" (spec §10.4). */
export function formatDate(iso: ISODate | undefined, locale: 'th' | 'en'): string {
  if (!iso) return '–';
  const d = new Date(`${iso}T00:00:00Z`);
  const tag = locale === 'th' ? 'th-TH-u-ca-buddhist' : 'en-GB';
  return new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d);
}

/** Date and time in Asia/Bangkok, e.g. "21 ก.ค. 2568 21:04" (Dime's e-mails are Bangkok time). */
export function formatDateTime(isoInstant: string, locale: 'th' | 'en'): string {
  const d = new Date(isoInstant);
  if (Number.isNaN(d.getTime())) return '–';
  const tag = locale === 'th' ? 'th-TH-u-ca-buddhist' : 'en-GB';
  return new Intl.DateTimeFormat(tag, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Bangkok',
  }).format(d);
}
