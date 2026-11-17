import Decimal from 'decimal.js';
import type { ISODate, StatementHolding, Transaction } from './types';
import { CLOSES, OPENS, type Split } from './lots';
import { holdingsCheck, type HoldingFinding, type HoldingsCheck, type SplitRatio } from './checks/holdingsCheck';

/**
 * M9: corporate actions read from the monthly statements and applied to the cost ledger.
 *
 * Dime's confirmation notes never mention a split or a ticker change; the monthly statement simply shows the new
 * share count or the new symbol (27 such events in the owner's files). Without them the ledger sells post-split shares
 * out of pre-split lots (wrong cost) or calls a sale of a renamed stock an oversell. The holdings cross-check finds
 * them; this module turns each SPLIT / RENAME finding into an action with an effective date and applies it:
 *
 * - a split multiplies the units of the open lots from its date, total cost unchanged (spec §5.1, `runLedger`);
 * - a rename moves the old symbol's earlier trades under the new symbol, so they form one book; a rename that came
 *   with a split also splits the new book.
 *
 * The statement only says "between these two month ends". When the stock traded inside that window, the date
 * decides which trades were before the split, so every candidate day is tried and the one that reproduces the
 * statement's count is kept. Detection only ever reads statements and notes; the user can turn any action off.
 */

export interface CorporateAction {
  /** Stable across reads: kind, symbols, ratio and the statement it was first seen on. */
  id: string;
  kind: 'SPLIT' | 'RENAME';
  /** The symbol before (for SPLIT, the only symbol). */
  symbol: string;
  /** RENAME only. */
  newSymbol?: string;
  split?: SplitRatio;
  /** Effective date used by the ledger. */
  date: ISODate;
  /** The month-end statements around it. */
  window: { from: ISODate; to: ISODate };
  /** No candidate day reproduced the statement's count; the month end is used. */
  uncertain: boolean;
}

export interface LedgerAdjustment {
  transactions: Transaction[];
  splits: Split[];
}

const TOL = new Decimal('0.000002');

export const actionId = (f: HoldingFinding): string =>
  f.kind === 'SPLIT'
    ? `SPLIT|${f.symbol}|${f.split.from}:${f.split.to}|${f.to}`
    : f.kind === 'RENAME'
      ? `RENAME|${f.oldSymbol}|${f.newSymbol}|${f.split ? `${f.split.from}:${f.split.to}` : '1:1'}|${f.to}`
      : `${f.kind}|${f.to}`;

/** Apply actions to a ledger input. Pure; trades are copied, never changed. */
export function applyCorporateActions(
  transactions: readonly Transaction[],
  actions: readonly CorporateAction[],
): LedgerAdjustment {
  // Chains (A → B, later B → C) resolve in date order.
  const renames = actions
    .filter((a) => a.kind === 'RENAME' && a.newSymbol)
    .sort((a, b) => a.date.localeCompare(b.date));
  const target = (symbol: string, date: ISODate): string => {
    let s = symbol;
    for (const r of renames) {
      if (r.symbol === s && date < r.date) s = r.newSymbol!;
    }
    return s;
  };
  const out = renames.length
    ? transactions.map((t) => {
        if (t.market !== 'OFFSHORE') return t;
        const s = target(t.symbol, t.tradeDate);
        return s === t.symbol ? t : { ...t, symbol: s };
      })
    : [...transactions];
  const splits: Split[] = actions
    .filter((a) => a.split)
    .map((a) => ({
      market: 'OFFSHORE' as const,
      // The book the split lands in: a later rename moves the trades (ETHZ split 10:1, then renamed FRMM), so the
      // split must follow them (found on the owner's files: the split was lost and FRMM showed 10× the shares).
      symbol: target(a.kind === 'RENAME' ? a.newSymbol! : a.symbol, a.date),
      date: a.date,
      ratio: new Decimal(a.split!.to).div(a.split!.from).toFixed(),
    }));
  return { transactions: out, splits };
}

/** Units of `symbol` held at the end of `date`, with the given actions applied. */
function unitsAt(
  transactions: readonly Transaction[],
  actions: readonly CorporateAction[],
  symbol: string,
  date: ISODate,
) {
  const adj = applyCorporateActions(transactions, actions);
  const events = [
    ...adj.transactions
      .filter((t) => !t.excludedReason && t.market === 'OFFSHORE' && t.symbol === symbol && t.tradeDate <= date)
      .filter((t) => OPENS.has(t.type) || CLOSES.has(t.type))
      .map((t) => ({ date: t.tradeDate, rank: 1, units: new Decimal(t.units).mul(CLOSES.has(t.type) ? -1 : 1) })),
    ...adj.splits
      .filter((s) => s.symbol === symbol && s.date <= date)
      .map((s) => ({ date: s.date, rank: 0, ratio: new Decimal(s.ratio) })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.rank - b.rank);
  let units = new Decimal(0);
  for (const e of events) units = 'ratio' in e ? units.mul(e.ratio) : units.plus(e.units);
  return units;
}

/** Actions from the statements' holdings, minus the ids the user turned off (`ignored`). */
export function detectCorporateActions(
  statements: readonly { asOf: ISODate; holdings?: readonly StatementHolding[] }[],
  transactions: readonly Transaction[],
  ignored: ReadonlySet<string> = new Set(),
  /** The holdings check of the same statements and trades, when the caller already ran it. */
  check: HoldingsCheck = holdingsCheck(statements, transactions),
): CorporateAction[] {
  const findings = check.findings.filter(
    (f) => (f.kind === 'SPLIT' || f.kind === 'RENAME') && !ignored.has(actionId(f)),
  );
  // Performance audit: trying each candidate day replays the trades, so only the symbols any action touches are
  // replayed (20,000 rows: 96 ms → a few ms).
  const involved = new Set(
    findings.flatMap((f) => (f.kind === 'SPLIT' ? [f.symbol] : f.kind === 'RENAME' ? [f.oldSymbol, f.newSymbol] : [])),
  );
  const relevant = transactions.filter((t) => involved.has(t.symbol));
  const actions: CorporateAction[] = [];
  for (const f of findings) {
    if (f.kind !== 'SPLIT' && f.kind !== 'RENAME') continue;
    const symbol = f.kind === 'SPLIT' ? f.symbol : f.oldSymbol;
    const finalSymbol = f.kind === 'SPLIT' ? f.symbol : f.newSymbol;
    const expected = new Decimal(f.kind === 'SPLIT' ? f.after : f.shares);
    const base = {
      id: actionId(f),
      kind: f.kind,
      symbol,
      ...(f.kind === 'RENAME' ? { newSymbol: f.newSymbol } : {}),
      ...(f.split ? { split: f.split } : {}),
      window: { from: f.from, to: f.to },
    };
    // Candidate days: each trade day inside the window, then the later statement. A split dated before the first trade
    // day gives the same counts as one on it, so that day also covers "the day after the earlier statement".
    const tradeDays = relevant
      .filter((t) => (t.symbol === symbol || t.symbol === finalSymbol) && t.tradeDate > f.from && t.tradeDate <= f.to)
      .map((t) => t.tradeDate);
    const candidates = [...new Set([...tradeDays, f.to])].sort();
    const pick = candidates.find((d) => {
      const trial = [...actions, { ...base, date: d, uncertain: false }];
      return unitsAt(relevant, trial, finalSymbol, f.to).minus(expected).abs().lte(TOL);
    });
    actions.push({ ...base, date: pick ?? f.to, uncertain: !pick });
  }
  return actions;
}

/** For callers that only need the ledger input: detect, drop the ignored ones, apply. */
export function adjustForCorporateActions(
  statements: readonly { asOf: ISODate; holdings?: readonly StatementHolding[] }[],
  transactions: readonly Transaction[],
  ignored: ReadonlySet<string> = new Set(),
): LedgerAdjustment & { actions: CorporateAction[]; check: HoldingsCheck } {
  const check = holdingsCheck(statements, transactions);
  const actions = detectCorporateActions(statements, transactions, ignored, check);
  return { ...applyCorporateActions(transactions, actions), actions, check };
}
