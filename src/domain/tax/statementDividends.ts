import Decimal from 'decimal.js';
import type { DecStr, ISODate, StatementSummary } from '../types';
import type { Dividend } from './types';

/**
 * Dividends estimated from Dime monthly statements (spec §4.8 "Dividend / WHT"). Confirmation notes carry no
 * dividends; each statement prints the gross dividend received since the account opened. The rise between two
 * statements is that period's gross dividend. US withholding is not printed, so the treaty rate is assumed and every
 * entry is marked as an estimate.
 */

const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

/** Thailand–US treaty rate with a W-8BEN on file (Dime renews it for its customers). */
export const ASSUMED_WHT_RATE = '0.15';

export interface StatementPoint extends StatementSummary {
  documentId: string;
}

export type StatementDividendWarning =
  /** The running total went down: a correction by Dime, or a statement from another account. That gap is skipped. */
  { kind: 'DECREASE'; asOf: ISODate; fromUSD: DecStr; toUSD: DecStr };

export interface StatementDividends {
  estimates: Dividend[];
  /** Gross USD already covered by dividends the user entered by hand, per period (so nothing is counted twice). */
  coveredByManualUSD: DecStr;
  warnings: StatementDividendWarning[];
  /** The latest running total, for display. */
  latest: StatementPoint | null;
}

/**
 * One estimated dividend per statement period with a rise in the running total, dated on the later statement. Hand-
 * entered dividends paid in the same period are subtracted first; the remainder (if any) is the estimate.
 */
export function dividendsFromStatements(
  statements: readonly StatementPoint[],
  manual: readonly Dividend[],
  whtRate: DecStr = ASSUMED_WHT_RATE,
): StatementDividends {
  // Several files can be the same month (a re-sent copy): one point per date.
  const byDate = new Map<ISODate, StatementPoint>();
  for (const s of statements) if (!byDate.has(s.asOf)) byDate.set(s.asOf, s);
  const points = [...byDate.values()].sort((a, b) => a.asOf.localeCompare(b.asOf));

  const estimates: Dividend[] = [];
  const warnings: StatementDividendWarning[] = [];
  let covered = new D(0);
  let prevDate: ISODate = '0000-00-00';
  let prevTotal = new D(0);
  for (const p of points) {
    const total = new D(p.dividendsToDateUSD);
    const rise = total.minus(prevTotal);
    if (rise.lt(0)) {
      warnings.push({ kind: 'DECREASE', asOf: p.asOf, fromUSD: prevTotal.toFixed(), toUSD: total.toFixed() });
    } else if (rise.gt(0)) {
      const entered = manual
        .filter((d) => d.source !== 'STATEMENT' && d.payDate > prevDate && d.payDate <= p.asOf)
        .reduce((s, d) => s.plus(d.grossUSD), new D(0));
      covered = covered.plus(D.min(entered, rise));
      const gross = D.max(0, rise.minus(entered)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      if (gross.gt(0)) {
        const wht = gross.mul(whtRate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        estimates.push({
          id: `stmt:${p.asOf}`,
          documentId: p.documentId,
          symbol: '',
          payDate: p.asOf,
          grossUSD: gross.toFixed(2),
          whtUSD: wht.toFixed(2),
          whtRate,
          netUSD: gross.minus(wht).toFixed(2),
          ...(p.fxBot ? { fxAtPay: p.fxBot } : {}),
          source: 'STATEMENT',
          estimated: true,
          periodFrom: prevDate === '0000-00-00' ? null : prevDate,
        });
      }
    }
    prevDate = p.asOf;
    prevTotal = total;
  }
  return { estimates, coveredByManualUSD: covered.toFixed(), warnings, latest: points[points.length - 1] ?? null };
}
