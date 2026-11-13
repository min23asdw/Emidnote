import type { ISODate } from '@/domain/types';

// Dates only, without decimal.js, so pages that show no money don't load it.

/**
 * One formatter per locale, made once: creating an Intl.DateTimeFormat per call cost 275 ms when the Tax page listed
 * thousands of sales (performance audit).
 */
const dateFormats = new Map<'th' | 'en', Intl.DateTimeFormat>();
const dateFormat = (locale: 'th' | 'en'): Intl.DateTimeFormat => {
  let f = dateFormats.get(locale);
  if (!f) {
    const tag = locale === 'th' ? 'th-TH-u-ca-buddhist' : 'en-GB';
    f = new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    dateFormats.set(locale, f);
  }
  return f;
};

/** "26 มิ.ย. 2569" (Buddhist era) or "26 Jun 2026" (spec §10.4). */
export function formatDate(iso: ISODate | undefined, locale: 'th' | 'en'): string {
  if (!iso) return '–';
  return dateFormat(locale).format(new Date(`${iso}T00:00:00Z`));
}

/** "10–15 ก.ค. 2568" or "27 มิ.ย. – 1 ก.ค. 2568": shared month and year said once; one date when both are the same. */
export function formatDateRange(from: ISODate, to: ISODate, locale: 'th' | 'en'): string {
  return dateFormat(locale).formatRange(new Date(`${from}T00:00:00Z`), new Date(`${to}T00:00:00Z`));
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
