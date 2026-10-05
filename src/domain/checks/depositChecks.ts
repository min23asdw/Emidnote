import Decimal from 'decimal.js';
import type { DecStr, ISODate, Transaction } from '../types';
import type { CashMovement } from '../tax/types';
import type { DepositReport } from '../tax/depositStatements';
import { nextDay, tradeCash } from './cashCheck';

/**
 * M9 cross-checks 2–4, on the deposit statements:
 * 2. continuity: no days missing between statements of one account, and each one opens where the previous closed;
 * 3. exchange rates: what a top-up was converted at, and each Save → FCD exchange, against the BOT month-end rate the
 *    monthly statement prints;
 * 4. top-ups and purchases, day by day: money sent that no purchase follows, and purchases with no money to pay.
 */

const DAY = 86_400_000;
const prevDay = (d: ISODate): ISODate => new Date(Date.parse(`${d}T00:00:00Z`) - DAY).toISOString().slice(0, 10);
const addDays = (d: ISODate, n: number): ISODate =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

// ---- 2. continuity ----

export interface ContinuityIssue {
  kind: 'GAP' | 'BALANCE_BREAK';
  product: 'SAVE' | 'FCD';
  account: string;
  from: ISODate;
  to: ISODate;
  /** BALANCE_BREAK: the earlier statement's closing and the later one's opening balance. */
  closing?: DecStr;
  opening?: DecStr;
}

export interface Continuity {
  issues: ContinuityIssue[];
  /** Spans with offshore trades but no deposit statement at all (money in is unknown there). */
  uncovered: { from: ISODate; to: ISODate }[];
}

export function continuityCheck(report: DepositReport, transactions: readonly Transaction[]): Continuity {
  const issues: ContinuityIssue[] = [];
  const byAccount = new Map<string, DepositReport['statements']>();
  for (const s of report.statements) {
    const k = `${s.product}|${s.account}`;
    byAccount.set(k, [...(byAccount.get(k) ?? []), s]);
  }
  for (const list of byAccount.values()) {
    const sorted = [...list].sort((a, b) => a.from.localeCompare(b.from));
    sorted.slice(1).forEach((s, i) => {
      const p = sorted[i]!;
      const base = { product: s.product, account: s.account };
      if (s.from > nextDay(p.to)) issues.push({ ...base, kind: 'GAP', from: nextDay(p.to), to: prevDay(s.from) });
      else if (s.from === nextDay(p.to) && !new Decimal(s.openingBalance).eq(p.closingBalance)) {
        issues.push({
          ...base,
          kind: 'BALANCE_BREAK',
          from: p.to,
          to: s.from,
          closing: p.closingBalance,
          opening: s.openingBalance,
        });
      }
    });
  }
  const offshore = transactions
    .filter((t) => !t.excludedReason && t.market === 'OFFSHORE')
    .map((t) => t.tradeDate)
    .sort();
  const uncovered: Continuity['uncovered'] = [];
  if (report.statements.length > 0 && offshore.length > 0) {
    let cursor = offshore[0]!;
    const end = offshore[offshore.length - 1]!;
    for (const c of report.covered) {
      if (c.from > cursor && cursor <= end)
        uncovered.push({ from: cursor, to: prevDay(c.from) < end ? prevDay(c.from) : end });
      if (nextDay(c.to) > cursor) cursor = nextDay(c.to);
    }
    if (cursor <= end) uncovered.push({ from: cursor, to: end });
  }
  return { issues, uncovered };
}

// ---- 3. exchange rates ----

export interface RateRow {
  date: ISODate;
  kind: 'TOP_UP' | 'EXCHANGE';
  rate: DecStr;
  /** The BOT month-end rate (of the month before or the month itself) closest to `rate`. */
  bot?: DecStr;
  /** rate ÷ BOT − 1, in percent. */
  diffPct?: DecStr;
  flagged: boolean;
}

/** Dime's rate sits a little above BOT's buying rate; more than this off means a conversion went wrong. */
export const RATE_TOLERANCE_PCT = 3;

export function rateCheck(
  report: DepositReport,
  depositMovements: readonly CashMovement[],
  botByMonth: ReadonlyMap<string, DecStr>,
): RateRow[] {
  // Only month-end rates are printed, and the baht can move a few percent within a month: compare with the month
  // ends on either side and keep the closer one.
  const bot = (d: ISODate, rate: Decimal) =>
    [botByMonth.get(prevDay(`${d.slice(0, 7)}-01`).slice(0, 7)), botByMonth.get(d.slice(0, 7))]
      .filter((x): x is DecStr => !!x)
      .sort((a, b) => rate.minus(a).abs().comparedTo(rate.minus(b).abs()))[0];
  const rows = [
    ...depositMovements
      .filter((m) => m.kind === 'THB_TO_USD' && m.fx)
      .map((m) => ({ date: m.date, kind: 'TOP_UP' as const, rate: new Decimal(m.fx!) })),
    ...report.exchanges.map((e) => ({ date: e.date, kind: 'EXCHANGE' as const, rate: new Decimal(e.rate) })),
  ];
  return rows
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((r) => {
      const b = bot(r.date, r.rate);
      const diff = b ? r.rate.div(b).minus(1).mul(100) : null;
      return {
        date: r.date,
        kind: r.kind,
        rate: r.rate.toFixed(4),
        ...(b ? { bot: b } : {}),
        ...(diff ? { diffPct: diff.toFixed(2) } : {}),
        flagged: !!diff && diff.abs().gt(RATE_TOLERANCE_PCT),
      };
    });
}

// ---- 4. top-ups and purchases ----

export interface TopUpCheck {
  /** Money sent in with no purchase from the day before to a week after. */
  unused: { date: ISODate; usd: DecStr }[];
  /**
   * Stretches where the account would have gone below zero: purchases with no money in yet (next-day money counts).
   * The walk restarts from each monthly statement's cash, so one missing transfer is one stretch, not every day after.
   */
  short: { from: ISODate; to: ISODate; maxUSD: DecStr }[];
  /** Cash at the start, from the monthly statement the day before the coverage starts (else 0). */
  openingUSD: DecStr;
}

/** Dividends and interest land in the account too and pay for small purchases; below this is not a finding. */
const SHORT_TOLERANCE = new Decimal(25);
const UNUSED_DAYS = 7;

export function topUpCheck(input: {
  covered: readonly { from: ISODate; to: ISODate }[];
  transactions: readonly Transaction[];
  movements: readonly CashMovement[];
  /** The statements' cash by calendar month end. */
  cashAt: ReadonlyMap<ISODate, DecStr>;
}): TopUpCheck {
  const trades = input.transactions.filter((t) => !t.excludedReason && t.market === 'OFFSHORE');
  const buys = new Set(trades.filter((t) => t.type === 'BUY').map((t) => t.tradeDate));
  const unused: TopUpCheck['unused'] = [];
  const short: TopUpCheck['short'] = [];
  let openingUSD = new Decimal(0);
  for (const [i, c] of input.covered.entries()) {
    const inSpan = (d: ISODate) => d >= c.from && d <= c.to;
    const opening = new Decimal(input.cashAt.get(prevDay(c.from)) ?? 0);
    if (i === 0) openingUSD = opening;
    const flow = new Map<ISODate, { inUSD: Decimal; other: Decimal }>();
    const add = (d: ISODate, key: 'inUSD' | 'other', v: Decimal) => {
      const cur = flow.get(d) ?? { inUSD: new Decimal(0), other: new Decimal(0) };
      flow.set(d, { ...cur, [key]: cur[key].plus(v) });
    };
    for (const t of trades) if (inSpan(t.tradeDate)) add(t.tradeDate, 'other', tradeCash(t));
    for (const m of input.movements) {
      if (!inSpan(m.date) || !m.amountUSD) continue;
      if (m.kind === 'THB_TO_USD' || m.kind === 'DEPOSIT_USD') {
        add(m.date, 'inUSD', new Decimal(m.amountUSD));
        const used = [...Array(UNUSED_DAYS + 2).keys()].some((k) => buys.has(addDays(m.date, k - 1)));
        if (!used) unused.push({ date: m.date, usd: new Decimal(m.amountUSD).toFixed(2) });
      } else if (m.kind === 'USD_TO_THB' || m.kind === 'WITHDRAW_USD')
        add(m.date, 'other', new Decimal(m.amountUSD).neg());
    }
    let balance = opening;
    let open: { from: ISODate; to: ISODate; max: Decimal } | null = null;
    const close = () => {
      if (open) short.push({ from: open.from, to: open.to, maxUSD: open.max.toFixed(2) });
      open = null;
    };
    const anchors = [...input.cashAt.keys()].filter(inSpan);
    for (const d of [...new Set([...flow.keys(), ...anchors])].sort()) {
      const f = flow.get(d);
      if (f) balance = balance.plus(f.inUSD).plus(f.other);
      // Thai-dated transfers and US-dated trades can be a day apart: tomorrow's money still pays for today.
      const gap = balance.plus(flow.get(nextDay(d))?.inUSD ?? 0).neg();
      if (gap.gt(SHORT_TOLERANCE)) {
        const cur: { from: ISODate; to: ISODate; max: Decimal } = open ?? { from: d, to: d, max: gap };
        open = { from: cur.from, to: d, max: Decimal.max(cur.max, gap) };
      } else close();
      // Month end: carry on from what the statement says the account held.
      const anchor = input.cashAt.get(d);
      if (anchor !== undefined) {
        close();
        balance = new Decimal(anchor);
      }
    }
    close();
  }
  return { unused, short, openingUSD: openingUSD.toFixed(2) };
}
