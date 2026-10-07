import Decimal from 'decimal.js';
import type { DecStr, ISODate, Transaction } from '../types';
import type { CashMovement, Dividend } from './types';

/**
 * Principal estimated from the user's own trades, for when no THB→USD transfers are recorded (user feedback: most
 * people don't have them, but every Dime note shows what each purchase cost). Walk the trades in date order with a
 * virtual USD balance: sale proceeds and dividends go in, purchases take from it first, transfers home take out. A
 * purchase the balance can't cover must have been paid with new money from Thailand — that part is principal.
 * Reinvested proceeds are therefore never counted as principal twice.
 */

const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
type Dec = InstanceType<typeof D>;
const ZERO = new D(0);

export interface PrincipalEstimate {
  /** One DEPOSIT_USD per day new money was needed, marked `source: 'ESTIMATE'`. */
  deposits: CashMovement[];
  totalUSD: DecStr;
  /** At the rates of the purchases it paid for. */
  totalTHB: DecStr;
  byYear: { year: number; usd: DecStr; thb: DecStr }[];
}

type Event =
  | { date: ISODate; rank: 0; usd: Dec } // money in: sale proceeds, dividends
  | { date: ISODate; rank: 1; usd: Dec; thbPerUsd: Dec | null; id: string } // a purchase
  | { date: ISODate; rank: 2; usd: Dec }; // money out of the USD account

const OPEN = new Set(['BUY', 'REW', 'EXC']);
const CLOSE = new Set(['SEL', 'EXP']);

function eventsOf(
  txs: readonly Transaction[],
  dividends: readonly Dividend[],
  outflows: readonly CashMovement[],
): Event[] {
  const ev: Event[] = [];
  for (const t of txs) {
    if (t.excludedReason || t.market !== 'OFFSHORE') continue;
    if (OPEN.has(t.type)) {
      const usd = new D(t.gross.ccy).plus(t.feeInclVat.ccy);
      const thb = t.gross.thb !== null && t.feeInclVat.thb !== null ? new D(t.gross.thb).plus(t.feeInclVat.thb) : null;
      if (usd.gt(0)) ev.push({ date: t.tradeDate, rank: 1, usd, thbPerUsd: thb ? thb.div(usd) : null, id: t.id });
    } else if (CLOSE.has(t.type)) {
      const net = new D(t.gross.ccy).minus(t.feeInclVat.ccy).minus(t.withholdingTax.ccy);
      if (net.gt(0)) ev.push({ date: t.tradeDate, rank: 0, usd: net });
    }
  }
  for (const d of dividends) if (new D(d.netUSD).gt(0)) ev.push({ date: d.payDate, rank: 0, usd: new D(d.netUSD) });
  for (const m of outflows) {
    if ((m.kind === 'USD_TO_THB' || m.kind === 'WITHDRAW_USD') && m.amountUSD) {
      ev.push({ date: m.date, rank: 2, usd: new D(m.amountUSD) });
    }
  }
  // Same day: proceeds before purchases (a same-day switch is not new money), outflows last.
  return ev.sort((a, b) => a.date.localeCompare(b.date) || a.rank - b.rank);
}

export function estimatePrincipal(
  txs: readonly Transaction[],
  dividends: readonly Dividend[],
  outflows: readonly CashMovement[],
): PrincipalEstimate {
  let cash = ZERO;
  const byDay = new Map<ISODate, { usd: Dec; thb: Dec }>();
  for (const e of eventsOf(txs, dividends, outflows)) {
    if (e.rank === 0) cash = cash.plus(e.usd);
    else if (e.rank === 2) cash = D.max(0, cash.minus(e.usd));
    else {
      const fromCash = D.min(cash, e.usd);
      cash = cash.minus(fromCash);
      const fresh = e.usd.minus(fromCash);
      if (fresh.gt(0)) {
        const day = byDay.get(e.date) ?? { usd: ZERO, thb: ZERO };
        byDay.set(e.date, { usd: day.usd.plus(fresh), thb: day.thb.plus(e.thbPerUsd ? fresh.mul(e.thbPerUsd) : ZERO) });
      }
    }
  }
  const days = [...byDay].sort(([a], [b]) => a.localeCompare(b));
  const deposits: CashMovement[] = days.map(([date, v]) => ({
    id: `est:${date}`,
    date,
    kind: 'DEPOSIT_USD',
    amountUSD: v.usd.toFixed(),
    amountTHB: v.thb.toDecimalPlaces(2).toFixed(),
    isRemittanceToThailand: false,
    source: 'ESTIMATE',
  }));
  const years = new Map<number, { usd: Dec; thb: Dec }>();
  for (const [date, v] of days) {
    const y = Number(date.slice(0, 4));
    const cur = years.get(y) ?? { usd: ZERO, thb: ZERO };
    years.set(y, { usd: cur.usd.plus(v.usd), thb: cur.thb.plus(v.thb) });
  }
  const total = days.reduce((s, [, v]) => ({ usd: s.usd.plus(v.usd), thb: s.thb.plus(v.thb) }), {
    usd: ZERO,
    thb: ZERO,
  });
  return {
    deposits,
    totalUSD: total.usd.toFixed(),
    totalTHB: total.thb.toDecimalPlaces(2).toFixed(),
    byYear: [...years]
      .sort(([a], [b]) => a - b)
      .map(([year, v]) => ({ year, usd: v.usd.toFixed(), thb: v.thb.toDecimalPlaces(2).toFixed() })),
  };
}
