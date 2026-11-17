import Decimal from 'decimal.js';
import type { DecStr } from '@/domain/types';

// Money is never a JS number (spec §2). Precision is generous; rounding happens only for display.
Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

/** A printed amount: `1,234.56`, `-3.10`, `(1.49)` (negative), `0.0075612`. */
const AMOUNT_RE = /^(?:\(\d[\d,]*(?:\.\d+)?\)|[-+]?\d[\d,]*(?:\.\d+)?)$/;

export function isAmount(s: string): boolean {
  return AMOUNT_RE.test(s.trim());
}

/** Spec §4.3 step 6. Throws on anything that is not a printed amount. */
export function parseDec(s: string): Decimal {
  const t = s
    .trim()
    .replace(/[,\s]/g, '')
    .replace(/^\((.*)\)$/, '-$1');
  if (!/^[-+]?\d+(\.\d+)?$/.test(t)) throw new Error(`not a number: "${s}"`);
  return new Decimal(t);
}

/** Canonical decimal string as printed, minus grouping: `(1.49)` → `-1.49`, `1,622.11` → `1622.11`. */
export function decStr(s: string): DecStr {
  const d = parseDec(s);
  const places = s.split('.')[1]?.replace(/\D/g, '').length ?? 0;
  return d.toFixed(places);
}

/** Drop thousands separators from an already-matched number: `1,234.56` → `1234.56`. */
export const stripGrouping = (s: string): string => s.replace(/,/g, '');

export function dec(s: DecStr): Decimal {
  return new Decimal(s);
}

export function sum(values: readonly (DecStr | null | undefined)[]): Decimal {
  return values.reduce<Decimal>((acc, v) => (v == null ? acc : acc.plus(v)), new Decimal(0));
}

export { Decimal };
