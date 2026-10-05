import type { ISODate } from '@/domain/types';

/**
 * Cell readers for the M9 CSV templates. They accept what a spreadsheet does to a cell on save (Thai-locale dates,
 * Buddhist years, thousands separators, currency signs) and reject anything they would have to guess.
 */

export type CellError = 'date' | 'dateAmbiguous' | 'number' | 'negative' | 'bool';

export type Cell<T> = { ok: true; value: T } | { ok: false; error: CellError };

const ok = <T>(value: T): Cell<T> => ({ ok: true, value });
const fail = <T>(error: CellError): Cell<T> => ({ ok: false, error });

/** Day/month order of slash dates. Decided per file, never per row, so one file can't mix both readings. */
export type DayOrder = 'DMY' | 'MDY';

const ISO = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/;
const SLASH = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/;
/** Excel may append a time to a date cell ("15/1/2025 0:00"). */
const TIME_TAIL = /\s+\d{1,2}:\d{2}(:\d{2})?(\s*[AaPp][Mm])?$/;

/** Buddhist-era years (2543 = 2000) as Excel saves them in the Thai locale. */
const gregorian = (y: number) => (y >= 2400 ? y - 543 : y);

function isoOf(y: number, m: number, d: number): ISODate | null {
  const year = gregorian(y);
  const iso = `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  // Round-trip: Date.parse would roll 2025-02-30 over to March.
  const t = Date.parse(`${iso}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === iso ? iso : null;
}

/**
 * The day order that reads every slash date of a file: a first part above 12 means day-first, a second part above
 * 12 means month-first. Both in one file → null (the caller reports it). Neither → day-first, the Thai default,
 * reported as `assumed`.
 */
export function detectDayOrder(cells: readonly string[]): { order: DayOrder; assumed: boolean } | null {
  let dmy = false;
  let mdy = false;
  let any = false;
  for (const raw of cells) {
    const m = SLASH.exec(raw.trim().replace(TIME_TAIL, ''));
    if (!m) continue;
    any = true;
    if (Number(m[1]) > 12) dmy = true;
    if (Number(m[2]) > 12) mdy = true;
  }
  if (dmy && mdy) return null;
  if (mdy) return { order: 'MDY', assumed: false };
  return { order: 'DMY', assumed: any && !dmy };
}

export function readDate(raw: string, order: DayOrder | null): Cell<ISODate> {
  const s = raw.trim().replace(TIME_TAIL, '');
  const iso = ISO.exec(s);
  if (iso) {
    const v = isoOf(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    return v ? ok(v) : fail('date');
  }
  const sl = SLASH.exec(s);
  if (!sl) return fail('date');
  if (!order) return fail('dateAmbiguous');
  const [a, b, y] = [Number(sl[1]), Number(sl[2]), Number(sl[3])];
  const v = order === 'DMY' ? isoOf(y, b, a) : isoOf(y, a, b);
  return v ? ok(v) : fail('date');
}

const CURRENCY = /^(?:฿|\$|THB|USD|US\$)\s*|\s*(?:฿|\$|THB|USD|บาท)$/i;

/**
 * A non-negative decimal as a plain string ("1,234.50" → "1234.50"). Empty → null. Signs and brackets are refused:
 * the row's type says which way the money went.
 */
export function readAmount(raw: string): Cell<string | null> {
  let s = raw.trim().replace(/[\s\u00A0]/g, '');
  if (s === '' || s === '-') return ok(null);
  s = s.replace(CURRENCY, '').replace(CURRENCY, '');
  if (/^[-−(]|\)$/.test(s)) return fail('negative');
  if (s.startsWith('+')) s = s.slice(1);
  // Thousands separators only in groups of three after a non-zero lead, so a decimal comma ("1,5", "0,500") is
  // refused rather than read as 15 or 500 (review).
  if (/^[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
  return /^\d+(\.\d+)?$/.test(s) ? ok(s) : fail('number');
}

const YES = new Set(['y', 'yes', 'true', '1', 'ใช่', 'x', '✓']);
const NO = new Set(['n', 'no', 'false', '0', 'ไม่', 'ไม่ใช่']);

/** Empty → null, so the caller can apply its own default. */
export function readBool(raw: string): Cell<boolean | null> {
  const s = raw.trim().toLowerCase();
  if (s === '') return ok(null);
  if (YES.has(s)) return ok(true);
  if (NO.has(s)) return ok(false);
  return fail('bool');
}

/** Header keys compared without case, spaces, dashes or underscores: "Amount USD" = "amount_usd". */
export const headerKey = (raw: string): string =>
  raw
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_\-()]+/g, '');
