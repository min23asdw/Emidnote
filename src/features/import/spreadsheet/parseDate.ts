import type { Cell, DateFormat } from './types';

export type DateResult = { kind: 'empty' } | { kind: 'invalid' } | { kind: 'ok'; iso: string };
export type DetectedDate = { kind: 'known'; format: Exclude<DateFormat, 'auto'> } | { kind: 'ambiguous' };

const pad = (n: number): string => String(n).padStart(2, '0');

function build(y: number, m: number, d: number): DateResult {
  // A Buddhist-era year (2567) is converted; anything else outside a sane range is not a date.
  const year = y > 2400 ? y - 543 : y;
  if (year < 1900 || year > 2200 || m < 1 || m > 12 || d < 1) return { kind: 'invalid' };
  const last = new Date(Date.UTC(year, m, 0)).getUTCDate();
  return d > last ? { kind: 'invalid' } : { kind: 'ok', iso: `${year}-${pad(m)}-${pad(d)}` };
}

/** Excel's day number (1900 system, as Excel itself reports it for dates after February 1900). */
function fromSerial(n: number): DateResult {
  if (!Number.isFinite(n) || n < 1 || n > 100_000) return { kind: 'invalid' };
  const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86_400_000);
  return build(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

interface Parts {
  a: number;
  b: number;
  c: number;
  /** The first part is a four-digit year. */
  yearFirst: boolean;
}

/** `2024-01-31`, `31/01/2024`, `31.1.24`, `20240131`, with an optional time after it. Null when it has another shape. */
function splitParts(text: string): Parts | null {
  const s = text.trim().replace(/[T\s].*$/, '');
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (compact) return { a: +compact[1]!, b: +compact[2]!, c: +compact[3]!, yearFirst: true };
  const m = /^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})$/.exec(s);
  if (!m) return null;
  const [a, b, c] = [m[1]!, m[2]!, m[3]!];
  const yearFirst = a.length === 4;
  if (!yearFirst && c.length !== 4 && c.length !== 2) return null;
  const yy = (v: string): number => (v.length === 2 ? 2000 + +v : +v);
  return yearFirst ? { a: +a, b: +b, c: +c, yearFirst } : { a: +a, b: +b, c: yy(c), yearFirst };
}

/** What the sample texts say: `YMD` for year-first, `DMY`/`MDY` when one part is above 12, else ambiguous. */
export function detectDateFormat(samples: readonly Cell[]): DetectedDate {
  let dmy = false;
  let mdy = false;
  let ymd = false;
  let ambiguous = false;
  for (const cell of samples) {
    if (typeof cell !== 'string') continue;
    const p = splitParts(cell);
    if (!p) continue;
    if (p.yearFirst) ymd = true;
    else if (p.a > 12) dmy = true;
    else if (p.b > 12) mdy = true;
    else ambiguous = true;
  }
  if (dmy && !mdy) return { kind: 'known', format: 'DMY' };
  if (mdy && !dmy) return { kind: 'known', format: 'MDY' };
  if (ymd && !dmy && !mdy && !ambiguous) return { kind: 'known', format: 'YMD' };
  if (!dmy && !mdy && !ymd && !ambiguous) return { kind: 'known', format: 'DMY' }; // numbers and real dates only
  return { kind: 'ambiguous' };
}

/** A real Date cell, an Excel serial number, or text in the given order (a year-first text is always year-first). */
export function parseDate(cell: Cell, format: Exclude<DateFormat, 'auto'>): DateResult {
  if (cell === null || cell === '') return { kind: 'empty' };
  if (cell instanceof Date) {
    return Number.isNaN(cell.getTime())
      ? { kind: 'invalid' }
      : build(cell.getUTCFullYear(), cell.getUTCMonth() + 1, cell.getUTCDate());
  }
  if (typeof cell === 'boolean') return { kind: 'invalid' };
  if (typeof cell === 'number')
    return cell >= 19_000_101 ? parseDate(String(Math.trunc(cell)), format) : fromSerial(cell);
  const text = cell.trim();
  if (/^\d{5}$/.test(text)) return fromSerial(Number(text));
  const p = splitParts(text);
  if (!p) return { kind: 'invalid' };
  if (p.yearFirst) return build(p.a, p.b, p.c);
  return format === 'MDY' ? build(p.c, p.a, p.b) : build(p.c, p.b, p.a);
}
