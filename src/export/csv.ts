import { EXPORT_COLUMNS, EXPORT_EXTRA } from './columns';
import type { TxRow } from './txRows';

/** UTF-8 byte order mark: without it Excel opens Thai text as mojibake (spec §8). */
export const BOM = '﻿';

/** A text cell starting like a formula is prefixed with ' so spreadsheet apps show it as text (CSV injection). */
const FORMULA_START = /^[=+\-@\t\r]/;

function cell(value: unknown, guard: boolean): string {
  if (value === null || value === undefined) return '';
  let s = typeof value === 'string' ? value : Array.isArray(value) ? value.join('; ') : String(value);
  if (guard && FORMULA_START.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Rows as CSV (RFC 4180, CRLF, BOM). Numbers are the exact decimal strings and dates ISO `YYYY-MM-DD`, so nothing is
 * rounded or reinterpreted by locale; `labels` gives the header text (the user's language).
 */
export function toCsv(rows: readonly TxRow[], labels: (key: string) => string): string {
  const cols = [
    ...EXPORT_COLUMNS.map((c) => ({ key: c.key, guard: c.kind === 'text' || c.kind === 'enum' })),
    ...EXPORT_EXTRA.map((key) => ({ key, guard: true })),
  ];
  const lines = [cols.map((c) => cell(labels(c.key), true)).join(',')];
  for (const r of rows) {
    lines.push(cols.map((c) => cell(r[c.key as keyof TxRow], c.guard)).join(','));
  }
  return BOM + lines.join('\r\n') + '\r\n';
}
