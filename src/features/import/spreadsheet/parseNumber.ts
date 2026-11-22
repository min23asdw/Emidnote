import Decimal from 'decimal.js';
import type { Cell, DecimalMark } from './types';

export type NumberResult = { kind: 'empty' } | { kind: 'invalid' } | { kind: 'ok'; value: Decimal };

const CURRENCY_MARKS = /[฿$€£¥\u00a0]/g;
const SPACES = /[\s'_\u202f]/g;

/**
 * Which character is the decimal mark in these sample texts: `,` only when the evidence says so (a comma after the
 * last point, a lone comma not followed by exactly three digits, or several points), else `.`.
 */
export function detectDecimal(samples: readonly string[]): '.' | ',' {
  let comma = 0;
  let point = 0;
  for (const raw of samples) {
    const s = raw.replace(CURRENCY_MARKS, '').replace(SPACES, '');
    const lastComma = s.lastIndexOf(',');
    const lastPoint = s.lastIndexOf('.');
    if (lastComma >= 0 && lastPoint >= 0) {
      if (lastComma > lastPoint) comma++;
      else point++;
    } else if (lastComma >= 0) {
      const commas = s.split(',').length - 1;
      if (commas === 1 && !/^[-+(]?\d{1,3},\d{3}\)?$/.test(s)) comma++;
    } else if (lastPoint >= 0) {
      if (s.split('.').length - 1 > 1) comma++;
      else point++;
    }
  }
  return comma > point ? ',' : '.';
}

/** The text of a cell for display and detection; dates and numbers as ISO / plain text. */
export function cellText(c: Cell): string {
  if (c === null) return '';
  if (c instanceof Date) return c.toISOString().slice(0, 10);
  return String(c);
}

/** A number cell, or text such as `1,234.50`, `1.234,50`, `฿ 12`, `(3.10)` (negative), with the chosen decimal mark. */
export function parseNumber(cell: Cell, mark: Exclude<DecimalMark, 'auto'>): NumberResult {
  if (cell === null || cell === '') return { kind: 'empty' };
  if (cell instanceof Date || typeof cell === 'boolean') return { kind: 'invalid' };
  if (typeof cell === 'number') return Number.isFinite(cell) ? { kind: 'ok', value: new Decimal(cell) } : invalid();
  let s = cell.replace(CURRENCY_MARKS, '').replace(SPACES, '');
  if (s === '') return { kind: 'empty' };
  let negative = false;
  const paren = /^\((.*)\)$/.exec(s);
  if (paren) {
    negative = true;
    s = paren[1]!;
  }
  s = mark === '.' ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.');
  if (!/^[-+]?(\d+(\.\d*)?|\.\d+)$/.test(s)) return invalid();
  const value = new Decimal(s);
  return { kind: 'ok', value: negative ? value.neg() : value };
}

function invalid(): NumberResult {
  return { kind: 'invalid' };
}
