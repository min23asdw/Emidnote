import type { ValidationIssue } from '@/domain/types';
import { Decimal, sum } from './numbers';
import { businessDaysBetween } from './dates';
import type { ParseResult, ParsedTransaction } from './types';

const CENT = new Decimal('0.01');

/** BUY-like rows add fee/WHT to gross; SEL-like rows subtract them (spec §4.5 V2). */
function feeSign(tx: ParsedTransaction): 1 | -1 | 0 {
  if (tx.type === 'BUY' || tx.type === 'REW' || tx.type === 'EXC') return 1;
  if (tx.type === 'SEL' || tx.type === 'EXP') return -1;
  return 0;
}

function v1(tx: ParsedTransaction, rowIdx: number): ValidationIssue | undefined {
  const units = new Decimal(tx.units);
  const diff = units.times(tx.unitPrice).minus(tx.gross.ccy).abs();
  const tol = units.times('0.005').plus(CENT); // printed price is rounded to 2dp (AIM 0.14 vs ≈0.1445)
  if (diff.lte(tol)) return undefined;
  return {
    rule: 'V1',
    level: 'WARN',
    rowIdx,
    message: 'gross differs from units × unit price',
    details: { diff: diff.toString(), tolerance: tol.toString() },
  };
}

function v2(tx: ParsedTransaction, rowIdx: number): ValidationIssue[] {
  const sign = feeSign(tx);
  if (sign === 0) return [];
  const out: ValidationIssue[] = [];
  for (const side of ['ccy', 'thb'] as const) {
    const gross = tx.gross[side];
    const fee = tx.feeInclVat[side];
    const wht = tx.withholdingTax[side];
    const total = tx.total[side];
    if (gross === null || fee === null || wht === null || total === null) continue;
    const expected = new Decimal(gross).plus(new Decimal(fee).plus(wht).times(sign));
    const diff = expected.minus(total).abs();
    if (diff.gt(CENT)) {
      out.push({
        rule: 'V2',
        level: 'ERROR',
        rowIdx,
        message: `total ${side.toUpperCase()} ≠ gross ${sign > 0 ? '+' : '−'} fee ${sign > 0 ? '+' : '−'} WHT`,
        details: { expected: expected.toString(), printed: total, diff: diff.toString() },
      });
    }
  }
  return out;
}

function v5(tx: ParsedTransaction, rowIdx: number, fxRate: string | undefined): ValidationIssue | undefined {
  if (tx.market !== 'OFFSHORE' || !fxRate || !tx.impliedFx) return undefined;
  const dev = new Decimal(tx.impliedFx).div(fxRate).minus(1).abs();
  if (dev.lte('0.005')) return undefined;
  return {
    rule: 'V5',
    level: 'WARN',
    rowIdx,
    message: 'implied FX differs from the BOT note by more than 0.5%',
    details: { impliedFx: tx.impliedFx, fxNote: fxRate },
  };
}

function v6(tx: ParsedTransaction, rowIdx: number): ValidationIssue | undefined {
  if (tx.settlementDate < tx.tradeDate) {
    return { rule: 'V6', level: 'WARN', rowIdx, message: 'settlement date is before the trade date' };
  }
  const bdays = businessDaysBetween(tx.tradeDate, tx.settlementDate);
  return bdays > 5
    ? { rule: 'V6', level: 'WARN', rowIdx, message: `settlement is T+${bdays} business days (> T+5)` }
    : undefined;
}

function totalCheck(
  rule: string,
  label: string,
  rows: readonly ParsedTransaction[],
  printed: string | undefined,
): ValidationIssue | undefined {
  if (printed === undefined) return undefined;
  // Fund notes print their order totals as gross unit value; their net (gross ± fee) is derived, not printed.
  const actual = sum(rows.map((r) => (r.instrument === 'FUND' ? r.gross.thb : r.total.thb)));
  const diff = actual.minus(printed).abs();
  const tol = CENT.times(Math.max(1, rows.length));
  if (diff.lte(tol)) return undefined;
  return {
    rule,
    level: 'ERROR',
    message: `Σ ${label} total THB ≠ printed summary`,
    details: { sum: actual.toFixed(2), printed, diff: diff.toString(), tolerance: tol.toString() },
  };
}

function v4(result: ParseResult): ValidationIssue | undefined {
  const s = result.summary;
  const feeExVat = s?.totalFeeAfterDiscountExVatTHB ?? s?.totalFeeExVatTHB;
  if (!s || feeExVat === undefined || s.totalVatTHB === undefined) return undefined;
  const expected = new Decimal(feeExVat).plus(s.totalVatTHB);
  const actual = sum(result.rows.map((r) => r.feeInclVat.thb));
  const diff = actual.minus(expected).abs();
  const tol = new Decimal('0.005').times(result.rows.length).plus('0.02'); // per-row VAT rounding drifts
  if (diff.lte(tol)) return undefined;
  return {
    rule: 'V4',
    level: 'WARN',
    message: 'Σ fee THB ≠ summary fee + VAT',
    details: {
      sum: actual.toFixed(2),
      expected: expected.toFixed(2),
      diff: diff.toString(),
      tolerance: tol.toString(),
    },
  };
}

/** Spec §4.5 rules that need only the document itself: V1–V6 and V8. V7/V9/V10 need the ledger. */
export function validateParse(result: ParseResult): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (result.rows.length === 0) issues.push({ rule: 'V8', level: 'ERROR', message: 'no transaction rows parsed' });
  result.rows.forEach((tx, i) => {
    const one = [v1(tx, i), v5(tx, i, result.fxNote?.rate), v6(tx, i)].filter((x): x is ValidationIssue => !!x);
    issues.push(...one, ...v2(tx, i));
  });
  const buys = result.rows.filter((r) => r.type === 'BUY'); // REW is not in Total Buy (spec §4.5 V3)
  const sells = result.rows.filter((r) => r.type === 'SEL');
  const v3 = totalCheck('V3', 'BUY', buys, result.summary?.totalBuyTHB);
  const v3b = totalCheck('V3b', 'SEL', sells, result.summary?.totalSellTHB);
  for (const issue of [v3, v3b, v4(result)]) if (issue) issues.push(issue);
  return issues;
}
