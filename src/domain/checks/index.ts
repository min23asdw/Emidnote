import type { DecStr, ISODate, StatementSummary, Transaction } from '../types';
import type { CashMovement } from '../tax/types';
import { isCovered, type DepositReport } from '../tax/depositStatements';
import { cashCheck, monthEnd, statementCash, type CashCheck } from './cashCheck';
import {
  continuityCheck,
  rateCheck,
  topUpCheck,
  type Continuity,
  type RateRow,
  type TopUpCheck,
} from './depositChecks';
import { holdingsCheck, type HoldingsCheck } from './holdingsCheck';

/**
 * M9: every cross-check between the three kinds of document — confirmation notes (each trade), monthly statements
 * (month-end cash, holdings, BOT rate) and KKP deposit statements (money in and out). Pure; the tax worker runs it
 * with the model, and the page shows it as a tool. Nothing here changes a tax figure.
 */
export interface CrossChecks {
  /** Monthly statements read by parser v2 (with cash and holdings); older ones need importing again. */
  statementsWithDetail: number;
  statementsWithoutDetail: number;
  cash: CashCheck;
  holdings: HoldingsCheck;
  continuity: Continuity;
  rates: RateRow[];
  topUps: TopUpCheck;
}

export function runCrossChecks(input: {
  statements: readonly StatementSummary[];
  /** Offshore, counted trades. */
  transactions: readonly Transaction[];
  /** Recorded + statement-derived movements (not the principal estimate). */
  movements: readonly CashMovement[];
  depositMovements: readonly CashMovement[];
  deposits: DepositReport;
  /** The holdings check, when the caller already ran it (the tax model does, for corporate actions). */
  holdings?: HoldingsCheck;
}): CrossChecks {
  // One statement per month end (re-sent copies print the same figures).
  const byDate = new Map<ISODate, StatementSummary>();
  for (const s of input.statements) if (!byDate.has(s.asOf) || s.totalUSD) byDate.set(s.asOf, s);
  const stmts = [...byDate.values()];
  const cashRows = stmts.map(statementCash).filter((x) => x !== null);
  const covered = (d: ISODate) => isCovered(d, input.deposits.covered);
  const botByMonth = new Map<string, DecStr>(
    stmts.filter((s) => s.fxBot).map((s) => [s.asOf.slice(0, 7), s.fxBot!] as [string, DecStr]),
  );
  return {
    statementsWithDetail: cashRows.length,
    statementsWithoutDetail: stmts.length - cashRows.length,
    cash: cashCheck({
      statements: cashRows,
      transactions: input.transactions,
      movements: input.movements,
      isCovered: covered,
    }),
    holdings: input.holdings ?? holdingsCheck(stmts, input.transactions),
    continuity: continuityCheck(input.deposits, input.transactions),
    rates: rateCheck(input.deposits, input.depositMovements, botByMonth),
    topUps: topUpCheck({
      covered: input.deposits.covered,
      transactions: input.transactions,
      movements: input.movements,
      // The statement's cash is as of the calendar month end (cashCheck.ts).
      cashAt: new Map(cashRows.map((c) => [monthEnd(c.asOf), c.cashUSD])),
    }),
  };
}
