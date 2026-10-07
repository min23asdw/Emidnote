import Decimal from 'decimal.js';
import type { DecStr, ISODate } from '../types';
import t2024 from '@/config/taxTables/2024.json';
import t2025 from '@/config/taxTables/2025.json';
import t2026 from '@/config/taxTables/2026.json';

/** Thai personal income tax tables and progressive tax (spec §7.2). */

const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
type Dec = InstanceType<typeof D>;
const str = (d: Dec): DecStr => d.toFixed();

export interface Bracket {
  /** Upper bound of net income for this rate; null = no limit. */
  upTo: DecStr | null;
  rate: DecStr;
}

export interface TaxTable {
  year: number;
  checkedAt: string;
  source: string;
  brackets: Bracket[];
  personalAllowance: DecStr;
  employmentExpense: { rate: DecStr; cap: DecStr };
  section48_2: { threshold: DecStr; rate: DecStr };
  filing: { paper: ISODate; online: ISODate | null; onlineSource: string | null };
}

/** Bundled tables (`src/config/taxTables/{year}.json`); checked against the Revenue Department before each release. */
export const TAX_TABLES: readonly TaxTable[] = [t2024, t2025, t2026];

/**
 * The table for a year. A year without its own table borrows the nearest one and says so (`assumed`), because the
 * rates have not changed since 2017 but nobody can promise they won't.
 */
export function taxTable(year: number): { table: TaxTable; assumed: boolean } {
  const exact = TAX_TABLES.find((t) => t.year === year);
  if (exact) return { table: exact, assumed: false };
  const sorted = [...TAX_TABLES].sort((a, b) => a.year - b.year);
  const nearest = year < sorted[0]!.year ? sorted[0]! : sorted[sorted.length - 1]!;
  return { table: { ...nearest, year }, assumed: true };
}

export interface BracketSlice {
  from: DecStr;
  to: DecStr | null;
  rate: DecStr;
  /** Net income taxed in this bracket. */
  taxed: DecStr;
  tax: DecStr;
}

/** How a net income fills each bracket. Negative income counts as 0. */
export function bracketBreakdown(net: DecStr, brackets: readonly Bracket[]): BracketSlice[] {
  const income = D.max(new D(net), 0);
  let from = new D(0);
  return brackets.map((b) => {
    const to = b.upTo === null ? null : new D(b.upTo);
    const taxed = D.max(0, D.min(income, to ?? income).minus(from));
    const slice = { from: str(from), to: b.upTo, rate: b.rate, taxed: str(taxed), tax: str(taxed.mul(b.rate)) };
    if (to) from = to;
    return slice;
  });
}

/** Progressive tax on net income (spec §7.2), exact; e.g. 5,000,000 → 1,265,000. */
export function progressiveTax(net: DecStr, brackets: readonly Bracket[]): DecStr {
  return str(bracketBreakdown(net, brackets).reduce((s, b) => s.plus(b.tax), new D(0)));
}

/** The rate on the next baht of net income. */
export function marginalRate(net: DecStr, brackets: readonly Bracket[]): DecStr {
  const income = new D(net);
  const b = brackets.find((x) => x.upTo === null || income.lt(x.upTo));
  return (b ?? brackets[brackets.length - 1]!).rate;
}

/** Room left (baht) before the next bracket starts; null in the top bracket. A negative net has more room. */
export function roomInBracket(net: DecStr, brackets: readonly Bracket[]): DecStr | null {
  const income = new D(net);
  const b = brackets.find((x) => x.upTo === null || income.lt(x.upTo));
  return b?.upTo == null ? null : str(new D(b.upTo).minus(income));
}

/** Spec §7.2 marginal impact: ΔTax(X) = Tax(base + X) − Tax(base). */
export function deltaTax(base: DecStr, extra: DecStr, brackets: readonly Bracket[]): DecStr {
  return str(new D(progressiveTax(str(new D(base).plus(extra)), brackets)).minus(progressiveTax(base, brackets)));
}

/**
 * Points for the "extra tax vs. extra income" chart: every bracket edge between `base` and `base + max`, so a line
 * through them is exact (the tax is piecewise linear).
 */
export function marginalCurve(
  base: DecStr,
  max: DecStr,
  brackets: readonly Bracket[],
): { extra: DecStr; deltaTax: DecStr; rate: DecStr }[] {
  // Not floored at 0: unused allowances absorb foreign income first, as in deltaTax and the planner.
  const b0 = new D(base);
  const top = new D(max);
  const xs = new Set<string>(['0', str(top)]);
  for (const b of brackets) {
    if (b.upTo === null) continue;
    const x = new D(b.upTo).minus(b0);
    if (x.gt(0) && x.lt(top)) xs.add(str(x));
  }
  return [...xs]
    .map((x) => new D(x))
    .sort((a, b) => a.cmp(b))
    .map((x) => ({
      extra: str(x),
      deltaTax: deltaTax(str(b0), str(x), brackets),
      rate: marginalRate(str(b0.plus(x)), brackets),
    }));
}
