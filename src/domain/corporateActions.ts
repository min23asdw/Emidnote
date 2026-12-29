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

/** A split day a data source (Massive) reported: `PIN|<symbol>|<old>:<new>|<day>`, kept with the other answers. */
export const pinId = (symbol: string, split: SplitRatio, day: ISODate): string =>
  `PIN|${symbol}|${split.from}:${split.to}|${day}`;

/** The pinned days for a stock and a ratio (the same ratio, however it is reduced). */
function pinnedDays(ignored: ReadonlySet<string>, symbol: string, split: SplitRatio): ISODate[] {
  const days: ISODate[] = [];
  for (const id of ignored) {
    const m = /^PIN\|([^|]+)\|(\d+):(\d+)\|(\d{4}-\d{2}-\d{2})$/.exec(id);
    if (m && m[1] === symbol && Number(m[2]) * split.to === Number(m[3]) * split.from) days.push(m[4]!);
  }
  // The latest one saved wins (the user's own edit comes after Massive's).
  return days.reverse();
}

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
    // A day a data source reported for this very split (see `pinId`) is tried first: the statements only bracket the
    // day, and the source knows it.
    const pinned =
      f.kind === 'SPLIT' ? pinnedDays(ignored, symbol, f.split).filter((d) => d > f.from && d <= f.to) : [];
    const rest = [...new Set([...tradeDays, f.to])].filter((d) => !pinned.includes(d)).sort();
    const pick = [...pinned, ...rest].find((d) => {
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
 * `ANSWER|<symbol>|<sale day>|<n>[|<split day>]` is "yes, 1 share became n, from the split day" (the sale day when there
 * is none: only trades before the split are multiplied, so a purchase made after it is not); n = 0 is "no split".
 */
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** A split as the key stored in an answer: "3" for 1 → 3, "3/2" for 2 → 3 (3 new shares for 2 old). */
export const ratioKeyOf = (r: SplitRatio): string => {
  const g = gcd(r.to, r.from);
  const to = r.to / g;
  const from = r.from / g;
  return from === 1 ? String(to) : `${to}/${from}`;
};

/** The ratio a stored key stands for; null unless it is a split (more shares than before). */
export function parseRatioKey(key: string): SplitRatio | null {
  const m = /^(\d{1,4})(?:\/(\d{1,4}))?$/.exec(key);
  if (!m) return null;
  const to = Number(m[1]);
  const from = m[2] === undefined ? 1 : Number(m[2]);
  return from >= 1 && to > from ? { from, to } : null;
}

/**
 * What the user typed as "1 old share became ...": 3, 1.5 or 3/2. Returns the stored key, or null when it is not a
 * split ratio (fewer or equal shares, or too many digits).
 */
export function ratioKeyFromText(text: string): string | null {
  const t = text.trim();
  const frac = /^(\d{1,4})\/(\d{1,4})$/.exec(t);
  if (frac) {
    const r = { to: Number(frac[1]), from: Number(frac[2]) };
    return r.from >= 1 && r.to > r.from ? ratioKeyOf(r) : null;
  }
  const dec = /^(\d{1,4})(?:\.(\d{1,4}))?$/.exec(t);
  if (!dec) return null;
  const places = (dec[2] ?? '').length;
  const from = 10 ** places;
  const to = Number(`${dec[1]}${dec[2] ?? ''}`);
  return to > from ? ratioKeyOf({ to, from }) : null;
}

export const answerId = (symbol: string, sellDate: ISODate, n: number | string, splitDate?: ISODate): string =>
  `ANSWER|${symbol}|${sellDate}|${n}${splitDate ? `|${splitDate}` : ''}`;

/**
 * `REVERSE|<symbol>|<statement day>|<n>` is the same for a reverse split: "yes, n old shares became 1", found by the
 * statement of that day showing fewer shares than the ledger; n = 0 is "no reverse split".
 */
export const reverseAnswerId = (symbol: string, statementDate: ISODate, n: number | string): string =>
  `REVERSE|${symbol}|${statementDate}|${n}`;

const ISO = /^\d{4}-\d{2}-\d{2}$/;
export const parseAnswers = (ignored: ReadonlySet<string>) =>
  [...ignored].flatMap((id) => {
    const [tag, symbol, sellDate, n, day] = id.split('|');
    if (!((tag === 'ANSWER' || tag === 'REVERSE') && symbol && sellDate && n !== undefined)) return [];
    // A split key is a whole number or a fraction like 3/2 (new shares per old). For a reverse split the same key
    // reads "old shares per new share": 3/2 is 3 old shares becoming 2. 0 is "no".
    const parsed = parseRatioKey(n);
    if (!(n === '0' || parsed)) return [];
    const ratio = parsed ? (tag === 'ANSWER' ? parsed : { from: parsed.to, to: parsed.from }) : null;
    // The split day only means something for a split, and never after the sale it explains.
    const splitDate = tag === 'ANSWER' && day && ISO.test(day) && day <= sellDate ? day : undefined;
    return [{ tag, symbol, sellDate, key: n, ratio, ...(splitDate ? { splitDate } : {}) }];
  });

/** A yes-answer as an action: nothing is guessed, the user gave the ratio. */
/**
 * A split or reverse split the user entered by hand with its exact day: `MANUAL|<symbol>|<old>:<new>|<day>`. Needs no
 * statement and no question, so it is how a reverse split the app never found is added.
 */
export const manualId = (symbol: string, split: SplitRatio, day: ISODate): string =>
  `MANUAL|${symbol}|${split.from}:${split.to}|${day}`;

const manualActions = (ignored: ReadonlySet<string>): CorporateAction[] =>
  [...ignored].flatMap((id) => {
    const m = /^MANUAL\|([^|]+)\|(\d+):(\d+)\|(\d{4}-\d{2}-\d{2})$/.exec(id);
    const split = m && { from: Number(m[2]), to: Number(m[3]) };
    if (!m || !split || split.from < 1 || split.to < 1 || split.from === split.to) return [];
    return [
      {
        id,
        kind: 'SPLIT' as const,
        symbol: m[1]!,
        split,
        date: m[4]!,
        window: { from: m[4]!, to: m[4]! },
        uncertain: false,
      },
    ];
  });

const answerActions = (ignored: ReadonlySet<string>): CorporateAction[] =>
  manualActions(ignored).concat(
    parseAnswers(ignored)
      .filter((a) => a.tag === 'ANSWER' && a.ratio)
      .map((a) => ({
        id: answerId(a.symbol, a.sellDate, ratioKeyOf(a.ratio!), a.splitDate),
        kind: 'SPLIT' as const,
        symbol: a.symbol,
        split: a.ratio!,
        date: a.splitDate ?? a.sellDate,
        window: { from: a.splitDate ?? a.sellDate, to: a.sellDate },
        uncertain: false,
      })),
  );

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
  for (const a of parseAnswers(ignored).filter((x) => x.tag === 'REVERSE' && x.ratio)) {
    const f = findings.find(
      (x) => (x.kind === 'GONE' || x.kind === 'DIFFERENT') && x.symbol === a.symbol && x.to === a.sellDate,
    );
    if (!f || (f.kind !== 'GONE' && f.kind !== 'DIFFERENT')) continue;
    const expected = new Decimal(f.kind === 'GONE' ? 0 : f.statementShares);
    const mine = transactions.filter((t) => t.symbol === a.symbol);
    const base = {
      id: reverseAnswerId(a.symbol, a.sellDate, a.key),
      kind: 'SPLIT' as const,
      symbol: a.symbol,
      split: a.ratio!,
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

export interface SplitEvent {
  date: ISODate;
  kind: 'BUY' | 'SELL' | 'SPLIT';
  /** Units for a trade, the ratio for a split. */
  v: DecStr;
  /** A trade's price per share as the note prints it. */
  px?: DecStr;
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
  /** SPLIT only: the sale's price per share, as the note prints it. */
  sellPx?: DecStr;
  /**
   * SPLIT only: this stock's trades and splits before the sale (units as the ledger sees them), so the screen can
   * replay them with the user's answer and see whether it covers the sale.
   */
  events?: SplitEvent[];
  /**
   * SPLIT only: the sale did not exceed what was held, but its price is a fraction of the last purchase's (or a known
   * split fell in between), so a split may have happened. Prices are per share in the shares the ledger holds.
   */
  partial?: { buyPrice: DecStr; sellPrice: DecStr; known?: boolean };
  /** SPLIT only: what the saved weekly closes suggest (filled in by the screen, not by the ledger). */
  fromPrices?: { key: string; day?: ISODate; week: ISODate };
  /** SPLIT only: saved weekly closes were checked and show no fall that looks like a split (filled in by the screen). */
  pricesChecked?: true;
  /** An answer already saved for this sale that the card replaces (and removes): an old one with no split day, or one a statement contradicts. */
  redo?: string;
  /** With `redo`: why. A statement disagrees with the saved answer, or the answer predates the split day. */
  redoWhy?: 'STATEMENT' | 'NO_DAY';
  /** With `redo` for a statement: the ratio the statement implies. */
  redoRatio?: number;
  /** SPLIT only: what the first statement on or after the sale shows, and the net trades between the sale and it. */
  nextStatement?: { shares: DecStr; later: DecStr };
}

/** Price ratios a split usually makes: 3-for-2, then 2 to 10 and the usual bigger ones. */
const COMMON_RATIOS = [1.5, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 20];

/** The sale's price is the last purchase's price divided by about a common split ratio. */
function nearCommonRatio(buyPx: Decimal, sell: Decimal): boolean {
  if (buyPx.lte(0) || sell.lte(0)) return false;
  const r = buyPx.div(sell).toNumber();
  // 3-for-2 sits close to ordinary price moves (a stock that fell a third), so it is held to a tighter band. The
  // others get room for the market moving between notes a month apart (a 2-for-1 seen at 1.8x to 2.3x).
  return COMMON_RATIOS.some((c) => Math.abs(r - c) / c <= (c === 1.5 ? 0.03 : 0.12));
}

/**
 * A split leaves a step in the prices printed on this stock's notes: two trades next to each other (the sale last)
 * whose prices differ by a common split ratio. A stock bought over many months and sold lower than an old lot, with
 * no such step anywhere, is a price that moved, not a split (a long dollar-cost-averaged position).
 */
function priceStepDay(
  events: readonly SplitEvent[],
  sell: { date: ISODate; px: Decimal },
  after: ISODate,
): ISODate | undefined {
  const trades = [
    ...events.filter((e) => e.kind !== 'SPLIT' && e.px).map((e) => ({ date: e.date, px: new Decimal(e.px!) })),
    ...(sell.px.gt(0) ? [sell] : []),
  ];
  // The latest step wins: steps the user already answered (on or before `after`) are not asked about again.
  for (let i = trades.length - 1; i >= 1; i--) {
    const to = trades[i]!;
    if (to.date <= after) break;
    // The sale has to be at the level after the step (84, then 28, then a sale at 29): a sale back up at 100 does
    // not fit a split at all.
    const level = to.px.gt(0) ? sell.px.div(to.px).toNumber() : 0;
    if (nearCommonRatio(trades[i - 1]!.px, to.px) && level >= 0.6 && level <= 1.67) return to.date;
  }
  return undefined;
}

/** An open purchase as the first-in-first-out ledger would sell it: its shares and its price per share today. */
interface OpenLot {
  units: Decimal;
  px: Decimal;
  date: ISODate;
}

/**
 * The lots a sale of `units` would take (oldest first), and the first of them whose price is a common split ratio
 * above the sale price. Comparing with the lots actually sold, not just the last purchase, finds a sale of old
 * shares after a later purchase at the new price (84 bought, split, 28 bought, 29 sold from the 84 lot).
 */
function lotsSold(queue: readonly OpenLot[], units: Decimal, sell: Decimal): { first?: OpenLot; match?: OpenLot } {
  let need = units;
  let first: OpenLot | undefined;
  for (const l of queue) {
    if (need.lte(TOL)) break;
    first ??= l;
    if (nearCommonRatio(l.px, sell)) return { first, match: l };
    need = need.minus(l.units);
  }
  return first ? { first } : {};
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
  known: readonly { symbol: string; date: ISODate }[] = [],
): SplitQuestion[] {
  const mineAnswers = parseAnswers(ignored).filter((a) => a.tag === 'ANSWER');
  const answered = new Set(mineAnswers.map((a) => `${a.symbol}|${a.sellDate}`));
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
  const queues = new Map<string, OpenLot[]>();
  const hist = new Map<string, SplitEvent[]>();
  const log = (symbol: string, e: SplitEvent) => {
    const list = hist.get(symbol);
    if (list) list.push(e);
    else hist.set(symbol, [e]);
  };
  const consume = (symbol: string, units: Decimal) => {
    const q = queues.get(symbol);
    let need = units;
    while (q?.length && need.gt(TOL)) {
      const l = q[0]!;
      if (l.units.lte(need.plus(TOL))) {
        need = need.minus(l.units);
        q.shift();
      } else {
        l.units = l.units.minus(need);
        need = new Decimal(0);
      }
    }
  };
  const out: SplitQuestion[] = [];
  for (const e of events) {
    if ('split' in e) {
      log(e.split.symbol, { date: e.date, kind: 'SPLIT', v: String(e.split.ratio) });
      held.set(e.split.symbol, (held.get(e.split.symbol) ?? new Decimal(0)).mul(e.split.ratio));
      // The open lots in the shares held after the split.
      for (const l of queues.get(e.split.symbol) ?? []) {
        l.units = l.units.mul(e.split.ratio);
        l.px = l.px.div(e.split.ratio);
      }
      continue;
    }
    const { t } = e;
    const before = held.get(t.symbol) ?? new Decimal(0);
    const units = new Decimal(t.units);
    if (OPENS.has(t.type)) {
      log(t.symbol, { date: t.tradeDate, kind: 'BUY', v: units.toFixed(), px: t.effectivePrice });
      held.set(t.symbol, before.plus(units));
      lastBuy.set(t.symbol, t.tradeDate);
      lastBuyId.set(t.symbol, t.id);
      const price = new Decimal(t.effectivePrice || 0);
      // An option's premium moves by multiples all the time: only stock prices say anything about a split.
      if (price.gt(0) && t.instrument !== 'OPTION') {
        const q = queues.get(t.symbol) ?? [];
        q.push({ units, px: price, date: t.tradeDate });
        queues.set(t.symbol, q);
      }
      continue;
    }
    const left = before.minus(units);
    // Only when something was held: a sale of a stock the ledger never bought is a missing note, not a split.
    const sameDay = out.find((o) => o.symbol === t.symbol && o.sellDate === t.tradeDate);
    if (sameDay && !answered.has(`${t.symbol}|${t.tradeDate}`)) {
      // Several sales of one stock on one day are one question: the answer has to cover all of them.
      sameDay.sold = new Decimal(sameDay.sold).plus(units).toFixed();
      log(t.symbol, { date: t.tradeDate, kind: 'SELL', v: units.toFixed(), px: t.effectivePrice });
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
        sellPx: t.effectivePrice,
        events: [...(hist.get(t.symbol) ?? [])],
        ...(lastBuyId.has(t.symbol) ? { buyTxId: lastBuyId.get(t.symbol)! } : {}),
      });
      // Only what was held can have been sold: the rest is what the answer would explain.
      log(t.symbol, { date: t.tradeDate, kind: 'SELL', v: Decimal.min(units, before).toFixed(), px: t.effectivePrice });
    } else {
      const sellPx = new Decimal(t.effectivePrice || 0);
      const sold =
        left.gte(-TOL) && before.gt(TOL) && t.instrument !== 'OPTION'
          ? lotsSold(queues.get(t.symbol) ?? [], units, sellPx)
          : {};
      // The evidence is a step in the prices on the notes, and this sale taking shares bought before it (not the
      // sale's price against the oldest lot: the market moves between notes a month apart).
      const lastAnswer = mineAnswers
        .filter((a) => a.symbol === t.symbol)
        .reduce((m, a) => (a.sellDate > m ? a.sellDate : m), '');
      const stepDay = priceStepDay(hist.get(t.symbol) ?? [], { date: t.tradeDate, px: sellPx }, lastAnswer);
      // The shares sold must have cost clearly more than they sold for: a split can only make the old price look
      // too high. A sale above the lot's price (bought at 52, sold at 72) cannot be a split, whatever the notes show.
      const partial = !!stepDay && !!sold.first && sold.first.date < stepDay && sold.first.px.gte(sellPx.times(1.25));
      const covered = mineAnswers.some(
        (a) => a.symbol === t.symbol && a.sellDate >= (lastBuy.get(t.symbol) ?? '') && a.sellDate <= t.tradeDate,
      );
      const knownSplit = known.some(
        (k) => k.symbol === t.symbol && k.date > (lastBuy.get(t.symbol) ?? t.tradeDate) && k.date <= t.tradeDate,
      );
      const px = (sold.match ?? sold.first)?.px;
      const sameDayQ = out.find((o) => o.symbol === t.symbol && o.sellDate === t.tradeDate);
      if (!covered && !sameDayQ && t.instrument !== 'OPTION' && (partial || (knownSplit && px && px.gt(0)))) {
        out.push({
          kind: 'SPLIT',
          answerDate: t.tradeDate,
          symbol: t.symbol,
          sellDate: t.tradeDate,
          held: before.toFixed(),
          sold: units.toFixed(),
          lastBuy: lastBuy.get(t.symbol) ?? t.tradeDate,
          sellTxId: t.id,
          sellPx: t.effectivePrice,
          events: [...(hist.get(t.symbol) ?? [])],
          partial: {
            buyPrice: (px ?? new Decimal(0)).toFixed(),
            sellPrice: new Decimal(t.effectivePrice || 0).toFixed(),
            ...(knownSplit ? { known: true } : {}),
          },
          ...(lastBuyId.has(t.symbol) ? { buyTxId: lastBuyId.get(t.symbol)! } : {}),
        });
      } else log(t.symbol, { date: t.tradeDate, kind: 'SELL', v: units.toFixed(), px: t.effectivePrice });
    }
    if (t.instrument !== 'OPTION') consume(t.symbol, units);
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

/**
 * Does a reverse split that really happened (`ratio.from` old shares became `ratio.to`, on `day`) explain the statement?
 * Replays the stock's notes with it and compares the shares at the statement day: they must match the statement.
 * Used to answer a reverse-split question from a known split without asking.
 */
export function reverseAccepts(
  transactions: readonly Transaction[],
  q: Pick<SplitQuestion, 'symbol' | 'answerDate' | 'statementShares'>,
  ratio: SplitRatio,
  day: ISODate,
): boolean {
  if (day > q.answerDate) return false;
  const mine = transactions.filter((t) => t.symbol === q.symbol);
  const trial: CorporateAction = {
    id: 'trial',
    kind: 'SPLIT',
    symbol: q.symbol,
    split: ratio,
    date: day,
    window: { from: day, to: q.answerDate },
    uncertain: false,
  };
  return unitsAt(mine, [trial], q.symbol, q.answerDate)
    .minus(q.statementShares ?? 0)
    .abs()
    .lte(TOL);
}

const rankOf = (e: SplitEvent) => (e.kind === 'SPLIT' ? 0 : e.kind === 'BUY' ? 1 : 2);

/** What the ledger holds just before the sale if 1 share became `n` on `splitDate`; null when an earlier sale breaks. */
function heldBeforeSale(q: SplitQuestion, n: Decimal.Value, splitDate: ISODate): Decimal | null {
  const all = [...(q.events ?? []), { date: splitDate, kind: 'SPLIT' as const, v: new Decimal(n).toFixed() }].sort(
    (a, b) => a.date.localeCompare(b.date) || rankOf(a) - rankOf(b),
  );
  let held = new Decimal(0);
  for (const e of all) {
    if (e.kind === 'SPLIT') held = held.mul(e.v);
    else held = e.kind === 'BUY' ? held.plus(e.v) : held.minus(e.v);
    if (held.lt(TOL.neg())) return null;
  }
  return held;
}

/** The days a split could have taken effect: after the first trade, up to the sale. Empty if the day cannot matter. */
export function splitDayRange(q: SplitQuestion): { min: ISODate; max: ISODate } | null {
  const days = [...new Set((q.events ?? []).filter((e) => e.kind !== 'SPLIT').map((e) => e.date))].sort();
  // With one trade day, every day after it multiplies the same shares: nothing to choose.
  return days.length >= 2 ? { min: days[0]!, max: q.sellDate } : null;
}

export interface SplitGap {
  /** The split took effect on this day: the first day of the later trade (a split comes before that day's trades). */
  day: ISODate;
  before: { date: ISODate; kind: 'BUY' | 'SELL'; units: DecStr; px?: DecStr };
  after: { date: ISODate; kind: 'BUY' | 'SELL'; units: DecStr; px?: DecStr };
}

/**
 * The places a split can sit between this stock's trades before the sale (the sale itself last): each gap is
 * "after this trade, before the next". Which gap does not change the ledger, only which purchases are multiplied.
 */
export function splitGaps(q: SplitQuestion): SplitGap[] {
  if (q.kind !== 'SPLIT') return [];
  const trades = [
    ...(q.events ?? []).filter((e): e is SplitEvent & { kind: 'BUY' | 'SELL' } => e.kind !== 'SPLIT'),
    { date: q.sellDate, kind: 'SELL' as const, v: q.sold, ...(q.sellPx ? { px: q.sellPx } : {}) },
  ];
  const gaps: SplitGap[] = [];
  for (let i = 1; i < trades.length; i++) {
    const a = trades[i - 1]!;
    const b = trades[i]!;
    // Trades on one day cannot be told apart by a split: only the days differ.
    if (a.date === b.date) continue;
    const pick = (e: (typeof trades)[number]) => ({
      date: e.date,
      kind: e.kind,
      units: e.v,
      ...(e.px ? { px: e.px } : {}),
    });
    gaps.push({ day: b.date, before: pick(a), after: pick(b) });
  }
  return gaps;
}

export interface SplitTradeDay {
  date: ISODate;
  trades: { kind: 'BUY' | 'SELL'; units: DecStr; px?: DecStr }[];
}

/**
 * The days this stock traded before the sale (the sale's day last), oldest first, for the card to list. The first day
 * is before any split and the last is after it; each day in between is the user's to place before or after.
 */
export function splitTradeDays(q: SplitQuestion): SplitTradeDay[] {
  if (q.kind !== 'SPLIT') return [];
  const trades = [
    ...(q.events ?? []).filter((e): e is SplitEvent & { kind: 'BUY' | 'SELL' } => e.kind !== 'SPLIT'),
    { date: q.sellDate, kind: 'SELL' as const, v: q.sold, ...(q.sellPx ? { px: q.sellPx } : {}) },
  ];
  const days: SplitTradeDay[] = [];
  for (const t of trades) {
    const one = { kind: t.kind, units: t.v, ...(t.px ? { px: t.px } : {}) };
    const last = days[days.length - 1];
    if (last && last.date === t.date) last.trades.push(one);
    else days.push({ date: t.date, trades: [one] });
  }
  return days;
}

/**
 * Do the prices line up across the split the user picked? The price before it, in new shares, should be near the price
 * right after it. A soft check (prices move): the card warns instead of refusing.
 */
export function priceBreak(
  q: SplitQuestion,
  n: Decimal.Value,
  day: ISODate,
): { before: DecStr; adjusted: DecStr; after: DecStr; ok: boolean } | null {
  const gap = splitGaps(q).find((g) => g.day === day);
  if (!gap?.before.px || !gap.after.px) return null;
  const before = new Decimal(gap.before.px);
  const after = new Decimal(gap.after.px);
  if (before.lte(0) || after.lte(0)) return null;
  const adjusted = before.div(n);
  const r = adjusted.div(after).toNumber();
  return { before: before.toFixed(), adjusted: adjusted.toFixed(), after: after.toFixed(), ok: r >= 0.7 && r <= 1.43 };
}

export interface SplitFit {
  /** Shares held just before the sale with this answer. */
  before: DecStr;
  /** They cover the sale. */
  enough: boolean;
  /** The ratio (new shares per old share, 1.5 for 3 for 2) that makes the next statement's count come out right. */
  expectedTo?: number;
  /** A sale that did not exceed the holding only: the old price in new shares is near the sale price. */
  priceNear?: boolean;
}

/**
 * Whether "1 share became `n` on `splitDate`" fits the notes: only trades before that day are multiplied, so a
 * purchase made after the split counts once. `null` when the answer breaks an earlier sale.
 */
export function splitFit(q: SplitQuestion, n: Decimal.Value, splitDate: ISODate): SplitFit | null {
  const before = heldBeforeSale(q, n, splitDate);
  if (!before) return null;
  const out: SplitFit = { before: before.toFixed(), enough: before.gte(new Decimal(q.sold).minus(TOL)) };
  const next = q.nextStatement;
  const one = heldBeforeSale(q, 1, splitDate);
  const two = heldBeforeSale(q, 2, splitDate);
  if (next && one && two) {
    // held(n) = a * n + b, and held(n) - sold + later = printed.
    const a = two.minus(one);
    const b = one.mul(2).minus(two);
    if (a.gt(TOL)) {
      const x = new Decimal(next.shares).minus(next.later).plus(q.sold).minus(b).div(a);
      // A whole ratio or one with a small denominator (3/2, 4/3, 5/4 ...).
      if (x.gt(1) && x.lte(9999) && x.mul(60).minus(x.mul(60).round()).abs().lte(TOL.mul(60)))
        out.expectedTo = x.toNumber();
    }
  }
  if (q.partial) {
    const buy = new Decimal(q.partial.buyPrice).div(n);
    const sell = new Decimal(q.partial.sellPrice);
    if (buy.gt(0) && sell.gt(0)) {
      const r = buy.div(sell).toNumber();
      out.priceNear = r >= 0.7 && r <= 1.43;
    }
  }
  return out;
}

/** The statement's ratio and the user's are the same number. */
export const sameRatio = (a: number, b: Decimal.Value): boolean => new Decimal(a).minus(b).abs().lte(0.000001);

/**
 * Whether the card may accept the answer. A sale that exceeded the holding needs it to cover the sale; a statement
 * after the sale must agree; a sale that did not exceed the holding needs a statement that agrees or a price that
 * lands near the sale price (nothing else could tell a right ratio from a wrong one).
 */
export function splitAccepts(q: SplitQuestion, n: Decimal.Value, splitDate: ISODate): boolean {
  const fit = splitFit(q, n, splitDate);
  if (!fit?.enough) return false;
  const agrees = fit.expectedTo !== undefined && sameRatio(fit.expectedTo, n);
  if (fit.expectedTo !== undefined && !agrees) return false;
  return q.partial ? agrees || !!fit.priceNear : true;
}

/** Everything the import screen asks about, from the same inputs the ledger is built from, oldest sale first. */
/** Answers saved before the split day existed: "1 became n" with no day, applied to every trade up to the sale. */
const isLegacyYes = (id: string): boolean => {
  const [tag, , , n, day] = id.split('|');
  return tag === 'ANSWER' && day === undefined && Number(n) >= 2;
};

/**
 * Open questions, plus the old yes-answers that need the split day: with more than one trade day before the sale such
 * an answer multiplied purchases made after the split too, so it is asked again (and kept as it is until answered).
 */
export function splitQuestions(
  statements: readonly { asOf: ISODate; holdings?: readonly StatementHolding[] }[],
  transactions: readonly Transaction[],
  ignored: ReadonlySet<string> = new Set(),
  known: readonly { symbol: string; date: ISODate }[] = [],
): SplitQuestion[] {
  const open = openQuestions(statements, transactions, ignored, known);
  const answers = [...ignored].filter((id) => id.startsWith('ANSWER|'));
  if (!answers.length) return open;
  // Every saved answer to a split question is looked at again without itself, to see what the notes and the
  // statements say about that sale: an old answer with no split day, or one a later statement contradicts, is
  // asked again (and stays applied until the user answers).
  const legacy = new Set(answers.filter(isLegacyYes));
  const bare = new Set([...ignored].filter((id) => !answers.includes(id)));
  const redo = openQuestions(statements, transactions, bare, known).flatMap((q): SplitQuestion[] => {
    if (q.kind !== 'SPLIT') return [];
    const id = answers.find((l) => l.startsWith(`ANSWER|${q.symbol}|${q.sellDate}|`));
    if (!id) return [];
    if (legacy.has(id) && splitDayRange(q)) return [{ ...q, redo: id, redoWhy: 'NO_DAY' }];
    const a = parseAnswers(new Set([id]))[0];
    const day = a?.splitDate ?? q.sellDate;
    const probe = a?.ratio ? splitFit(q, new Decimal(a.ratio.to).div(a.ratio.from), day) : splitFit(q, 1, day);
    const implied = probe?.expectedTo;
    if (implied === undefined) return [];
    const said = a?.ratio ? new Decimal(a.ratio.to).div(a.ratio.from) : null;
    return !said || !sameRatio(implied, said) ? [{ ...q, redo: id, redoWhy: 'STATEMENT', redoRatio: implied }] : [];
  });
  return [...open, ...redo].sort((x, y) => x.sellDate.localeCompare(y.sellDate) || x.symbol.localeCompare(y.symbol));
}

function openQuestions(
  statements: readonly { asOf: ISODate; holdings?: readonly StatementHolding[] }[],
  transactions: readonly Transaction[],
  ignored: ReadonlySet<string>,
  known: readonly { symbol: string; date: ISODate }[],
): SplitQuestion[] {
  const check = holdingsCheck(statements, transactions);
  const actions = detectCorporateActions(statements, transactions, ignored, check);
  const adj = applyCorporateActions(transactions, actions);
  const splitQs = findSplitQuestions(transactions, actions, ignored, known).map((q): SplitQuestion => {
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
    return { ...q, nextStatement: { shares: printed.toFixed(), later: later.toFixed() } };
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
