import type { ISODate } from '@/domain/types';

const MONTHS_EN = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];
const MONTHS_TH = [
  'มกราคม',
  'กุมภาพันธ์',
  'มีนาคม',
  'เมษายน',
  'พฤษภาคม',
  'มิถุนายน',
  'กรกฎาคม',
  'สิงหาคม',
  'กันยายน',
  'ตุลาคม',
  'พฤศจิกายน',
  'ธันวาคม',
];

const pad = (n: number): string => String(n).padStart(2, '0');

function toIso(y: number, m: number, d: number): ISODate | undefined {
  const year = y > 2400 ? y - 543 : y; // Buddhist Era → CE (spec §4.2)
  const dt = new Date(Date.UTC(year, m - 1, d));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return undefined;
  return `${year}-${pad(m)}-${pad(d)}`;
}

/** `dd/MM/yyyy` (CE or BE) → ISO. */
export function parseDmy(s: string): ISODate | undefined {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s.trim());
  return m ? toIso(Number(m[3]), Number(m[2]), Number(m[1])) : undefined;
}

/** `22 August 2025` or `22 สิงหาคม 2568` → ISO. */
export function parseLongDate(s: string): ISODate | undefined {
  const m = /^(\d{1,2})\s+(\S+)\s+(\d{4})$/.exec(s.trim().replace(/\s+/g, ' '));
  if (!m) return undefined;
  const name = m[2]!.toLowerCase();
  let month = MONTHS_EN.indexOf(name);
  if (month < 0) month = MONTHS_TH.indexOf(m[2]!);
  return month < 0 ? undefined : toIso(Number(m[3]), month + 1, Number(m[1]));
}

export function addDays(iso: ISODate, n: number): ISODate {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Weekdays strictly after `from` up to and including `to` (no holiday calendar). */
export function businessDaysBetween(from: ISODate, to: ISODate): number {
  let n = 0;
  for (let d = from; d < to;) {
    d = addDays(d, 1);
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (wd !== 0 && wd !== 6) n++;
  }
  return n;
}

/** Calendar date of an instant in Asia/Bangkok (UTC+7, no DST). Dime's emails quote Bangkok dates. */
export function bangkokDate(isoInstant: string): ISODate | undefined {
  const t = Date.parse(isoInstant);
  return Number.isNaN(t) ? undefined : new Date(t + 7 * 3600_000).toISOString().slice(0, 10);
}
