import Decimal from 'decimal.js';
import type { DecStr, ISODate, StatementSummary, Transaction } from '../types';
import type { CashMovement } from '../tax/types';

/**
 * M9 cross-check 1: the USD cash of the Dime offshore account, month by month.
 *
 * Between two monthly statements the account's cash changes by: sales − purchases (trade date) + money sent in −
 * money taken out + dividends and anything else. The statement gives the cash at each month end; the confirmation
 * notes give the trades; deposit statements (or the user's records) give money in and out. What is left over is
 * "unexplained": dividends (net of US tax) if everything is complete, otherwise a missing note or transfer.
 *
 * Which cash and which month end (user question "why is October off?", checked on the owner's statements):
 * - The printed "Cash Balance" is the cash to use. "Total Balance − Σ market value" leaves out proceeds of a sale that
 *   has not settled: $449.76 sold on 30 Sep 2025 was spent on 1 Oct, and that cash made October look $435 short.
 * - The statement is dated the last trading day, but its cash is as of the calendar month end: a top-up on Saturday
 *   31 Jan 2026 is already in the "30 January" cash. Money in and out is therefore counted up to the calendar month
 *   end; trades up to the printed date (none fall in between).
 * Of the eight combinations this one fits best (Σ|left| 263 vs 925 for the one used first).
 * - Tolerance: $5 or 1% of purchases, plus 1.5% of money in whose USD is derived (a Dime! Save top-up converted at
 *   the next trade's rate), because the conversion itself is an estimate.
 */

export interface StatementCash {
  asOf: ISODate;
  /** The statement's Cash Balance, as of the calendar month end. */
  cashUSD: DecStr;
  dividendsToDateUSD: DecStr;
}

export type MonthStatus = 'ok' | 'timing' | 'gap' | 'uncovered';

export interface CashMonth {
  from: ISODate;
  to: ISODate;
  /** Every day of the month is covered by a deposit statement (or the user's own records are complete). */
  covered: boolean;
  cashChangeUSD: DecStr;
  /** Sales − purchases, by trade date. */
  tradesUSD: DecStr;
  moneyInUSD: DecStr;
  moneyOutUSD: DecStr;
  /** Rise of the statement's gross dividends to date. */
  dividendsGrossUSD: DecStr;
  /** cash change − trades − money in + money out. Dividends belong here. */
  unexplainedUSD: DecStr;
  /** unexplained − gross dividends: should be ≤ 0 and small (US tax withheld). */
  afterDividendsUSD: DecStr;
  status: MonthStatus;
  /** `timing` only: the neighbouring month it cancels against, and what the two leave together. */
  pair?: { to: ISODate; afterDividendsUSD: DecStr };
}

export interface CashCheck {
  months: CashMonth[];
  /** Σ afterDividends over covered months: offsets of month-boundary timing cancel here. */
  coveredRemainderUSD: DecStr;
}

/** A month is fine within this, or within 1% of what was bought. */
export const CASH_TOLERANCE_USD = 5;

const sum = (xs: readonly Decimal[]) => xs.reduce((s, x) => s.plus(x), new Decimal(0));

export function statementCash(s: StatementSummary): StatementCash | null {
  if (!s.cashUSD) return null;
  return { asOf: s.asOf, cashUSD: s.cashUSD, dividendsToDateUSD: s.dividendsToDateUSD };
}

/** Cash effect of a trade (USD): sales add their net proceeds, purchases take their total. */
export function tradeCash(t: Transaction): Decimal {
  if (t.type === 'BUY') return new Decimal(t.total.ccy).neg();
  if (t.type === 'SEL') return new Decimal(t.total.ccy);
  return new Decimal(0);
}

/** The calendar month end of a statement date (statements are dated the month's last trading day). */
export const monthEnd = (d: ISODate): ISODate =>
  new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)), 0)).toISOString().slice(0, 10);

/** A Dime! Save top-up's USD is derived from the next trade's rate (depositStatements.ts), so it is approximate. */
const derivedUSD = (m: CashMovement) => m.source === 'PARSED' && m.kind === 'THB_TO_USD';
const CONVERSION_TOLERANCE = 0.015;

const isIn = (m: CashMovement) => m.kind === 'THB_TO_USD' || m.kind === 'DEPOSIT_USD' || m.kind === 'INTEREST';
const isOut = (m: CashMovement) => m.kind === 'USD_TO_THB' || m.kind === 'WITHDRAW_USD';

export function cashCheck(input: {
  statements: readonly StatementCash[];
  /** Offshore, counted (not excluded) trades. */
  transactions: readonly Transaction[];
  /** Recorded and statement-derived movements (never the principal estimate). */
  movements: readonly CashMovement[];
  /** Days whose money in and out is fully known. */
  isCovered(date: ISODate): boolean;
}): CashCheck {
  const stmts = [...input.statements].sort((a, b) => a.asOf.localeCompare(b.asOf));
  // Performance audit: trades are walked once in date order (was: every month filtered all of them).
  const sorted = [...input.transactions].sort((x, y) => x.tradeDate.localeCompare(y.tradeDate));
  let cursor = 0;
  while (cursor < sorted.length && stmts[0] && sorted[cursor]!.tradeDate <= stmts[0].asOf) cursor++;
  const raw = stmts.slice(1).map((b, i) => {
    const a = stmts[i]!;
    const within = (d: ISODate) => d > monthEnd(a.asOf) && d <= monthEnd(b.asOf);
    let trades = new Decimal(0);
    let bought = new Decimal(0);
    for (; cursor < sorted.length && sorted[cursor]!.tradeDate <= b.asOf; cursor++) {
      const t = sorted[cursor]!;
      trades = trades.plus(tradeCash(t));
      if (t.type === 'BUY') bought = bought.plus(t.total.ccy);
    }
    const moves = input.movements.filter((m) => within(m.date) && m.amountUSD);
    const moneyIn = sum(moves.filter(isIn).map((m) => new Decimal(m.amountUSD!)));
    const moneyOut = sum(moves.filter(isOut).map((m) => new Decimal(m.amountUSD!)));
    const change = new Decimal(b.cashUSD).minus(a.cashUSD);
    const divs = new Decimal(b.dividendsToDateUSD).minus(a.dividendsToDateUSD);
    const unexplained = change.minus(trades).minus(moneyIn).plus(moneyOut);
    const covered = input.isCovered(nextDay(monthEnd(a.asOf))) && input.isCovered(monthEnd(b.asOf));
    const derived = sum(moves.filter(derivedUSD).map((m) => new Decimal(m.amountUSD!)));
    const tol = Decimal.max(CASH_TOLERANCE_USD, bought.mul(0.01)).plus(derived.mul(CONVERSION_TOLERANCE));
    return { a, b, trades, moneyIn, moneyOut, change, divs, unexplained, covered, tol, after: unexplained.minus(divs) };
  });
  const fine = (x: Decimal, tol: Decimal, divs: Decimal) => x.lte(tol) && x.gte(divs.neg().minus(tol));
  const months = raw.map((m, i): CashMonth => {
    let status: MonthStatus = 'uncovered';
    let pair: CashMonth['pair'];
    if (m.covered) {
      if (fine(m.after, m.tol, m.divs)) status = 'ok';
      else {
        // Money that arrives just after a month end for a trade just before it (or the other way round) shows as
        // +x in one month and −x in the next.
        const n = [raw[i - 1], raw[i + 1]].find(
          (x) => x?.covered && fine(m.after.plus(x.after), m.tol.plus(x.tol), m.divs.plus(x.divs)),
        );
        status = n ? 'timing' : 'gap';
        if (n) pair = { to: n.b.asOf, afterDividendsUSD: m.after.plus(n.after).toFixed(2) };
      }
    }
    return {
      from: nextDay(monthEnd(m.a.asOf)),
      to: m.b.asOf,
      covered: m.covered,
      cashChangeUSD: m.change.toFixed(2),
      tradesUSD: m.trades.toFixed(2),
      moneyInUSD: m.moneyIn.toFixed(2),
      moneyOutUSD: m.moneyOut.toFixed(2),
      dividendsGrossUSD: m.divs.toFixed(2),
      unexplainedUSD: m.unexplained.toFixed(2),
      afterDividendsUSD: m.after.toFixed(2),
      status,
      ...(pair ? { pair } : {}),
    };
  });
  return {
    months,
    coveredRemainderUSD: sum(raw.filter((m) => m.covered).map((m) => m.after)).toFixed(2),
  };
}

export function nextDay(d: ISODate): ISODate {
  return new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}
