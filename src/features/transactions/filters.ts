import Decimal from 'decimal.js';
import type { TxRow } from '@/export/txRows';
import type { ColKind } from '@/export/columns';

/** Value of a per-column filter (spec §8: text / enum / range / date range). */
export type FilterValue =
  | { kind: 'text'; q: string }
  | { kind: 'enum'; values: string[] }
  | { kind: 'num'; min?: string; max?: string }
  | { kind: 'date'; from?: string; to?: string };

export function isEmptyFilter(f: FilterValue | undefined): boolean {
  if (!f) return true;
  switch (f.kind) {
    case 'text':
      return f.q.trim() === '';
    case 'enum':
      return f.values.length === 0;
    case 'num':
      return !f.min && !f.max;
    case 'date':
      return !f.from && !f.to;
  }
}

const asDecimal = (s: string | undefined): Decimal | null => {
  if (!s) return null;
  try {
    return new Decimal(s.replace(/,/g, ''));
  } catch {
    return null;
  }
};

interface Bound {
  n: number;
  d: Decimal;
}
const parsed = new WeakMap<object, { min: Bound | null; max: Bound | null }>();
/** The two bounds of a range filter, parsed once per filter value instead of once per row. */
function boundsOf(f: Extract<FilterValue, { kind: 'num' }>) {
  let b = parsed.get(f);
  if (!b) {
    const bound = (s: string | undefined): Bound | null => {
      const d = asDecimal(s);
      return d ? { n: d.toNumber(), d } : null;
    };
    b = { min: bound(f.min), max: bound(f.max) };
    parsed.set(f, b);
  }
  return b;
}
/**
 * Compare as plain numbers, and only fall back to exact decimals when the two are within rounding error of each
 * other: so 0.1370540 vs 0.137054 still compare exactly, but the common case costs no Decimal.
 */
const clear = (n: number, bound: Bound): number => {
  const diff = n - bound.n;
  return Math.abs(diff) > 1e-9 * Math.max(1, Math.abs(bound.n)) ? diff : 0;
};
const atLeast = (s: string, n: number, b: Bound): boolean => {
  const c = clear(n, b);
  return c !== 0 ? c > 0 : new Decimal(s).gte(b.d);
};
const atMost = (s: string, n: number, b: Bound): boolean => {
  const c = clear(n, b);
  return c !== 0 ? c < 0 : new Decimal(s).lte(b.d);
};

/** Does one cell value pass a column filter? Ranges compare as Decimal, so 0.1370540 vs 0.137054 is exact. */
export function matchesFilter(value: unknown, f: FilterValue): boolean {
  switch (f.kind) {
    case 'text':
      return String(value ?? '')
        .toLowerCase()
        .includes(f.q.trim().toLowerCase());
    case 'enum':
      return f.values.includes(String(value ?? ''));
    case 'num': {
      if (value === null || value === undefined || value === '') return false;
      const { min, max } = boundsOf(f);
      const s = value as string;
      const n = Number(s);
      return (!min || atLeast(s, n, min)) && (!max || atMost(s, n, max));
    }
    case 'date': {
      const v = String(value ?? '');
      return v !== '' && (!f.from || v >= f.from) && (!f.to || v <= f.to);
    }
  }
}

export const emptyFilter = (kind: ColKind): FilterValue =>
  kind === 'text' ? { kind, q: '' } : kind === 'enum' ? { kind, values: [] } : kind === 'num' ? { kind } : { kind };

/** Subsequence match: "nvd" and "nda" both find NVDA. */
function fuzzy(needle: string, hay: string): boolean {
  let i = 0;
  for (let j = 0; j < hay.length && i < needle.length; j++) if (hay[j] === needle[i]) i++;
  return i === needle.length;
}

/**
 * Global search (spec §8: "fuzzy ticker/OrderID/Invoice"). Every word must match somewhere: tickers match as a
 * subsequence; order ids, invoice numbers and file names as substrings. Subsequences of long digit strings
 * would match almost every invoice.
 */
export function globalMatch(row: TxRow, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const symbol = row.symbol.toLowerCase();
  const exact = [row.orderId, row.taxInvoiceNo, row.fileName].map((s) => s.toLowerCase());
  return words.every((w) => fuzzy(w, symbol) || exact.some((k) => k.includes(w)));
}

/** Numeric sort key for decimal strings (ordering only; arithmetic always uses Decimal). */
export const sortKey = (v: unknown): number => {
  if (v === null || v === undefined || v === '') return Number.NEGATIVE_INFINITY;
  const n = Number(v);
  return Number.isFinite(n) ? n : Number.NEGATIVE_INFINITY;
};

/** Rows that bring shares in (+) or take them out (−). */
const INFLOW = new Set(['BUY', 'REW', 'EXC']);
const OUTFLOW = new Set(['SEL', 'EXP']);

/**
 * Money and units in the view, split by direction (excluded rows never count, spec §8). Adding buys and sells
 * together would give turnover, which reads like a portfolio value but is not one.
 */
export function flowSums(rows: readonly TxRow[], key: keyof TxRow): { bought: string; sold: string; net: string } {
  let bought = new Decimal(0);
  let sold = new Decimal(0);
  for (const r of rows) {
    const v = r[key];
    if (r.excludedReason || typeof v !== 'string' || v === '') continue;
    if (INFLOW.has(r.type)) bought = bought.plus(v);
    else if (OUTFLOW.has(r.type)) sold = sold.plus(v);
  }
  return { bought: bought.toString(), sold: sold.toString(), net: bought.minus(sold).toString() };
}

/** Columns whose group total is net (in − out); fees and withholding tax are paid on both sides, so they add up. */
const NET_KEYS = new Set<keyof TxRow>(['units', 'grossCcy', 'grossThb', 'totalCcy', 'totalThb']);

/** A group row's Σ for one column: net for units and amounts, a plain sum for fees and tax. */
export function groupSum(rows: readonly TxRow[], key: keyof TxRow): string {
  if (NET_KEYS.has(key)) return flowSums(rows, key).net;
  let s = new Decimal(0);
  for (const r of rows) {
    const v = r[key];
    if (!r.excludedReason && typeof v === 'string' && v !== '') s = s.plus(v);
  }
  return s.toString();
}
