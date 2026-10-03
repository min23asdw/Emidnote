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
      const v = new Decimal(value as string);
      const min = asDecimal(f.min);
      const max = asDecimal(f.max);
      return (!min || v.gte(min)) && (!max || v.lte(max));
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

/** Σ of a decimal column over the rows that count (excluded rows never enter aggregates, spec §8). */
export function sumCounted(rows: readonly TxRow[], key: keyof TxRow): string {
  let s = new Decimal(0);
  for (const r of rows) {
    if (r.excludedReason) continue;
    const v = r[key];
    if (typeof v === 'string' && v !== '') s = s.plus(v);
  }
  return s.toString();
}
