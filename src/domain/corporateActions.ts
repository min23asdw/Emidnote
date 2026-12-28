import Decimal from 'decimal.js';
import type { DecStr, ISODate, StatementHolding, Transaction } from './types';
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
/** The share-count tolerance the screens use to match an answer to a statement: the same one the ledger uses. */
export const SHARES_MATCH_TOL = TOL;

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
  // What the user answered counts as known: a statement finding the answer already explains is not applied again
  // (the holdings check runs on the raw trades, so after an oversell it can read the same gap as a split), and the
  // day search sees the answered ledger.
  const answered = answerActions(ignored);
  for (const f of findings) {
    if (f.kind !== 'SPLIT' && f.kind !== 'RENAME') continue;
    const symbol = f.kind === 'SPLIT' ? f.symbol : f.oldSymbol;
    const finalSymbol = f.kind === 'SPLIT' ? f.symbol : f.newSymbol;
    const expected = new Decimal(f.kind === 'SPLIT' ? f.after : f.shares);
    // Only this stock's answers matter to its ledger; replaying everyone's for every trial day was the slow part.
    const mine = answered.filter((a) => a.symbol === symbol || a.symbol === finalSymbol);
    if (
      f.kind === 'SPLIT' &&
      mine.length > 0 &&
      unitsAt(relevant, [...mine, ...actions], finalSymbol, f.to)
        .minus(expected)
        .abs()
        .lte(TOL)
    )
      continue;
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
      const trial = [...mine, ...actions, { ...base, date: d, uncertain: false }];
      return unitsAt(relevant, trial, finalSymbol, f.to).minus(expected).abs().lte(TOL);
    });
    actions.push({ ...base, date: pick ?? f.to, uncertain: !pick });
  }
  return [...actions, ...answerActions(ignored), ...reverseActions(check.findings, transactions, actions, ignored)];
}

/**
 * Answers to "was there a split?", kept as strings in the same list as the turned-off actions (`ignored`), so every
 * place that already carries that list (dashboard, tax, Excel export) sees them with no new plumbing:
 * `ANSWER|<symbol>|<sale day>|<n>` is "yes, 1 share became n, from the sale day"; n = 0 is "no split".
 */
export const answerId = (symbol: string, sellDate: ISODate, n: number): string => `ANSWER|${symbol}|${sellDate}|${n}`;

/**
 * `REVERSE|<symbol>|<statement day>|<n>` is the same for a reverse split: "yes, n old shares became 1", found by the
 * statement of that day showing fewer shares than the ledger; n = 0 is "no reverse split".
 */
export const reverseAnswerId = (symbol: string, statementDate: ISODate, n: number): string =>
  `REVERSE|${symbol}|${statementDate}|${n}`;

const parseAnswers = (ignored: ReadonlySet<string>) =>
  [...ignored].flatMap((id) => {
    const [tag, symbol, sellDate, n] = id.split('|');
    const to = Number(n);
    return (tag === 'ANSWER' || tag === 'REVERSE') && symbol && sellDate && Number.isInteger(to) && to >= 0
      ? [{ tag, symbol, sellDate, to }]
      : [];
  });

/** A yes-answer as an action: nothing is guessed, the user gave the ratio. */
const answerActions = (ignored: ReadonlySet<string>): CorporateAction[] =>
  parseAnswers(ignored)
    .filter((a) => a.tag === 'ANSWER' && a.to >= 2)
    .map((a) => ({
      id: answerId(a.symbol, a.sellDate, a.to),
      kind: 'SPLIT' as const,
      symbol: a.symbol,
      split: { from: 1, to: a.to },
      date: a.sellDate,
      window: { from: a.sellDate, to: a.sellDate },
      uncertain: false,
    }));

/**
 * A yes-answer to a reverse-split question: `n` old shares became 1, dated by trying each trade day in the statement
 * window and keeping the one that makes the ledger's share count match the statement (nothing for a stock that
 * is gone). Nothing is applied without the user's answer.
 */
function reverseActions(
  findings: readonly HoldingFinding[],
  transactions: readonly Transaction[],
  known: readonly CorporateAction[],
  ignored: ReadonlySet<string>,
): CorporateAction[] {
  const out: CorporateAction[] = [];
  for (const a of parseAnswers(ignored).filter((x) => x.tag === 'REVERSE' && x.to >= 2)) {
    const f = findings.find(
      (x) => (x.kind === 'GONE' || x.kind === 'DIFFERENT') && x.symbol === a.symbol && x.to === a.sellDate,
    );
    if (!f || (f.kind !== 'GONE' && f.kind !== 'DIFFERENT')) continue;
    const expected = new Decimal(f.kind === 'GONE' ? 0 : f.statementShares);
    const mine = transactions.filter((t) => t.symbol === a.symbol);
    const base = {
      id: reverseAnswerId(a.symbol, a.sellDate, a.to),
      kind: 'SPLIT' as const,
      symbol: a.symbol,
      split: { from: a.to, to: 1 },
      window: { from: f.from, to: f.to },
    };
    const days = mine.filter((t) => t.tradeDate > f.from && t.tradeDate <= f.to).map((t) => t.tradeDate);
    const pick = [...new Set([...days, f.to])].sort().find((d) => {
      const trial = [...known, ...out, { ...base, date: d, uncertain: false }];
      return unitsAt(mine, trial, a.symbol, f.to).minus(expected).abs().lte(TOL);
    });
    out.push({ ...base, date: pick ?? f.to, uncertain: !pick });
  }
  return out;
}

/**
 * A question for the user about a stock the notes cannot explain: a sale of more shares than the ledger holds (a
 * split could explain it), or a stock the statements show with fewer shares than the ledger (a reverse split).
 */
export interface SplitQuestion {
  kind: 'SPLIT' | 'REVERSE';
  /** The day the answer is filed under: the sale day for a split, the statement day for a reverse split. */
  answerDate: ISODate;
  /** REVERSE only: the shares the statement shows (0 when the stock is not on it). */
  statementShares?: DecStr;
  symbol: string;
  /** The sale day: the split, if any, took effect on or before it. */
  sellDate: ISODate;
  /** Shares the ledger held just before the sale, and shares the sale gave away. */
  held: DecStr;
  sold: DecStr;
  /** The day of the latest purchase before the sale: a split that explains the sale came after it. */
  lastBuy: ISODate;
  /** The sale's row and the latest purchase's row, so the screen can open the notes they came from. */
  sellTxId: string;
  buyTxId?: string;
  /**
   * SPLIT only: the ratio that makes the next statement's count come out right, when it is a whole number >= 2
   * (from the first statement on or after the sale: what the ledger would hold after the answer must equal it).
   * Absent when there is no such statement or the sum does not give a whole ratio, and then nothing is enforced.
   */
  expectedTo?: number;
}

/**
 * Splits the statements cannot show: a stock bought before a split and sold after it, all between two month ends,
 * is on no statement (a fund bought at 586 and sold at 94). The ledger then sees a sale of more shares than it holds.
 * That can also be a buy note that was never imported, so nothing is applied on its own: each such sale is a
 * question for the user, who knows the ratio. Once answered (yes with a ratio, or no) it is not asked again.
 */
export function findSplitQuestions(
  transactions: readonly Transaction[],
  actions: readonly CorporateAction[],
  ignored: ReadonlySet<string> = new Set(),
): SplitQuestion[] {
  const answered = new Set(
    parseAnswers(ignored)
      .filter((a) => a.tag === 'ANSWER')
      .map((a) => `${a.symbol}|${a.sellDate}`),
  );
  const adj = applyCorporateActions(transactions, actions);
  const events = [
    ...adj.transactions
      .filter((t) => !t.excludedReason && t.market === 'OFFSHORE' && (OPENS.has(t.type) || CLOSES.has(t.type)))
      .map((t) => ({ date: t.tradeDate, rank: OPENS.has(t.type) ? 1 : 2, t })),
    ...adj.splits.map((s) => ({ date: s.date, rank: 0, split: s })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.rank - b.rank);
  const held = new Map<string, Decimal>();
  const lastBuy = new Map<string, ISODate>();
  const lastBuyId = new Map<string, string>();
  const out: SplitQuestion[] = [];
  for (const e of events) {
    if ('split' in e) {
      held.set(e.split.symbol, (held.get(e.split.symbol) ?? new Decimal(0)).mul(e.split.ratio));
      continue;
    }
    const { t } = e;
    const before = held.get(t.symbol) ?? new Decimal(0);
    const units = new Decimal(t.units);
    if (OPENS.has(t.type)) {
      held.set(t.symbol, before.plus(units));
      lastBuy.set(t.symbol, t.tradeDate);
      lastBuyId.set(t.symbol, t.id);
      continue;
    }
    const left = before.minus(units);
    // Only when something was held: a sale of a stock the ledger never bought is a missing note, not a split.
    const sameDay = out.find((o) => o.symbol === t.symbol && o.sellDate === t.tradeDate);
    if (sameDay && !answered.has(`${t.symbol}|${t.tradeDate}`)) {
      // Several sales of one stock on one day are one question: the answer has to cover all of them.
      sameDay.sold = new Decimal(sameDay.sold).plus(units).toFixed();
    } else if (left.lt(-TOL) && before.gt(TOL) && !answered.has(`${t.symbol}|${t.tradeDate}`)) {
      out.push({
        kind: 'SPLIT',
        answerDate: t.tradeDate,
        symbol: t.symbol,
        sellDate: t.tradeDate,
        held: before.toFixed(),
        sold: units.toFixed(),
        lastBuy: lastBuy.get(t.symbol) ?? t.tradeDate,
        sellTxId: t.id,
        ...(lastBuyId.has(t.symbol) ? { buyTxId: lastBuyId.get(t.symbol)! } : {}),
      });
    }
    held.set(t.symbol, left.lt(0) ? new Decimal(0) : left);
  }
  return out;
}

/**
 * Reverse splits the statements show but the notes do not: the ledger holds more of a stock than the statement does
 * (or the stock is gone from it) and some of it was sold in that window. A fund closed with cash paid out looks the
 * same without the sale, so a sale in the window is required before asking. Applied only on a yes-answer.
 */
export function findReverseQuestions(
  check: HoldingsCheck,
  transactions: readonly Transaction[],
  ignored: ReadonlySet<string> = new Set(),
): SplitQuestion[] {
  const answered = new Set(
    parseAnswers(ignored)
      .filter((a) => a.tag === 'REVERSE')
      .map((a) => `${a.symbol}|${a.sellDate}`),
  );
  const out: SplitQuestion[] = [];
  // Looked up per finding: group once instead of scanning every trade for each of thousands of findings.
  const bySymbol = new Map<string, Transaction[]>();
  for (const t of transactions) {
    if (t.excludedReason || t.market !== 'OFFSHORE') continue;
    const list = bySymbol.get(t.symbol);
    if (list) list.push(t);
    else bySymbol.set(t.symbol, [t]);
  }
  for (const f of check.findings) {
    if (f.kind !== 'GONE' && f.kind !== 'DIFFERENT') continue;
    const ledger = new Decimal(f.kind === 'GONE' ? f.shares : f.ledgerShares);
    const statement = new Decimal(f.kind === 'GONE' ? 0 : f.statementShares);
    if (ledger.lte(statement.plus(TOL)) || answered.has(`${f.symbol}|${f.to}`)) continue;
    const mine = bySymbol.get(f.symbol) ?? [];
    const byDate = (x: Transaction, y: Transaction) => x.tradeDate.localeCompare(y.tradeDate);
    const sells = mine.filter((t) => CLOSES.has(t.type) && t.tradeDate > f.from && t.tradeDate <= f.to).sort(byDate);
    const last = sells[sells.length - 1];
    if (!last) continue;
    const buy = mine
      .filter((t) => OPENS.has(t.type) && t.tradeDate <= f.to)
      .sort(byDate)
      .pop();
    out.push({
      kind: 'REVERSE',
      answerDate: f.to,
      statementShares: statement.toFixed(),
      symbol: f.symbol,
      sellDate: last.tradeDate,
      held: ledger.toFixed(),
      sold: sells.reduce((sum, t) => sum.plus(t.units), new Decimal(0)).toFixed(),
      lastBuy: buy?.tradeDate ?? last.tradeDate,
      sellTxId: last.id,
      ...(buy ? { buyTxId: buy.id } : {}),
    });
  }
  return out;
}

/** Everything the import screen asks about, from the same inputs the ledger is built from, oldest sale first. */
export function splitQuestions(
  statements: readonly { asOf: ISODate; holdings?: readonly StatementHolding[] }[],
  transactions: readonly Transaction[],
  ignored: ReadonlySet<string> = new Set(),
): SplitQuestion[] {
  const check = holdingsCheck(statements, transactions);
  const actions = detectCorporateActions(statements, transactions, ignored, check);
  const adj = applyCorporateActions(transactions, actions);
  const splitQs = findSplitQuestions(transactions, actions, ignored).map((q): SplitQuestion => {
    const st = [...statements]
      .filter((x) => x.holdings && x.asOf >= q.sellDate)
      .sort((a, b) => a.asOf.localeCompare(b.asOf))[0];
    // Another split in between would make the sum below wrong: enforce nothing then.
    if (!st || adj.splits.some((x) => x.symbol === q.symbol && x.date > q.sellDate && x.date <= st.asOf)) return q;
    const printed = new Decimal(st.holdings!.find((h) => h.symbol === q.symbol)?.shares ?? 0);
    const later = adj.transactions
      .filter(
        (t) =>
          !t.excludedReason &&
          t.market === 'OFFSHORE' &&
          t.symbol === q.symbol &&
          // The sale day itself is already inside held and sold (buys come before sales within a day).
          t.tradeDate > q.sellDate &&
          t.tradeDate <= st.asOf,
      )
      .filter((t) => OPENS.has(t.type) || CLOSES.has(t.type))
      .reduce((sum, t) => sum.plus(new Decimal(t.units).mul(CLOSES.has(t.type) ? -1 : 1)), new Decimal(0));
    // held * n - sold + (trades after the sale day, up to the statement) = printed
    const n = printed.minus(later).plus(q.sold).div(q.held);
    return n.isInteger() && n.gte(2) && n.lte(9999) ? { ...q, expectedTo: n.toNumber() } : q;
  });
  return [...splitQs, ...findReverseQuestions(check, transactions, ignored)].sort(
    (x, y) => x.sellDate.localeCompare(y.sellDate) || x.symbol.localeCompare(y.symbol),
  );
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
