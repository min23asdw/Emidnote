import Decimal from 'decimal.js';
import type { ISODate, SourceDocument, StatementHolding, StatementSummary, Transaction } from '@/domain/types';
import type { Dividend } from '@/domain/tax/types';
import { addDays, SAMPLE_END } from '@/features/demo/samplePlan';
import { sampleDividends, sampleTransactions } from './sample';
import { SAMPLE_FX, samplePrice } from './samplePrices';

/**
 * The money side of the sample portfolio: the baht sent to the broker each month and the month-end statements that
 * result. One cash model feeds both the Dashboard's month-end balance sheet (statements) and the tour's Tax records
 * (movements), so they agree with the trades and the dividends. The investor tops the USD account up just before the
 * first trade of each month, enough for that month's buys plus a small buffer (sales and dividends pile up as cash, so
 * some months need no top-up), and sends a little home now and then.
 */

export interface SampleMovement {
  id: string;
  date: ISODate;
  kind: 'THB_TO_USD' | 'USD_TO_THB';
  amountUSD: string;
  amountTHB: string;
  fx: string;
  /** A transfer back to a Thai account. */
  home?: true;
}

export interface SampleCash {
  movements: SampleMovement[];
  /** The USD cash after every flow up to and including each date that has one. */
  balance: readonly { date: ISODate; cash: number }[];
}

export type SampleStatement = Pick<SourceDocument, 'docType' | 'statement'>;

/** USD left in the account after each top-up. */
const BUFFER_USD = 60;
const MIN_TOP_UP_USD = 500;
/** The bank's spread on its USD/THB rate. */
const BANK_SPREAD = 0.0035;
/** Days the investor sends money home (fixed, weekdays), the most they send and what they leave in the account. */
const HOME_DATES: readonly ISODate[] = ['2025-07-10', '2026-01-15', '2026-08-12'];
const HOME_MAX_USD = 3000;
const HOME_KEEP_USD = 400;

const ceilTo = (v: number, step: number): number => Math.ceil(v / step) * step;
const weekday = (d: ISODate): number => new Date(`${d}T00:00:00Z`).getUTCDay();
const monthOf = (d: ISODate): string => d.slice(0, 7);

function dayBefore(d: ISODate): ISODate {
  let p = addDays(d, -1);
  while ([0, 6].includes(weekday(p))) p = addDays(p, -1);
  return p;
}

const bankRate = (date: ISODate, sign: 1 | -1): string =>
  (samplePrice(SAMPLE_FX, date) * (1 + sign * BANK_SPREAD)).toFixed(4);

interface Flow {
  date: ISODate;
  /** 0 = top-up, 1 = trade or dividend, 2 = transfer home (decided when reached). */
  order: 0 | 1 | 2;
  delta: number;
  /** A top-up: the month whose buys it covers. */
  month?: string;
}

/** What the trades and dividends do to the USD cash, and what the buys of each month add up to. */
function ledgerFlows(
  txs: readonly Transaction[],
  dividends: readonly Dividend[],
): { flows: Flow[]; buys: Map<string, number> } {
  const flows: Flow[] = [];
  const buys = new Map<string, number>();
  for (const t of txs) {
    if (t.type === 'REW') continue;
    const usd = Number(t.total.ccy);
    flows.push({ date: t.tradeDate, order: 1, delta: t.type === 'SEL' ? usd : -usd });
    if (t.type === 'BUY') buys.set(monthOf(t.tradeDate), (buys.get(monthOf(t.tradeDate)) ?? 0) + usd);
  }
  for (const d of dividends) flows.push({ date: d.payDate, order: 1, delta: Number(d.netUSD) });
  return { flows, buys };
}

export function sampleCash(txs: readonly Transaction[], dividends: readonly Dividend[]): SampleCash {
  const { flows, buys } = ledgerFlows(txs, dividends);
  const firstTrade = new Map<string, ISODate>();
  for (const t of txs)
    if (!firstTrade.has(monthOf(t.tradeDate)) || t.tradeDate < firstTrade.get(monthOf(t.tradeDate))!) {
      firstTrade.set(monthOf(t.tradeDate), t.tradeDate);
    }
  const homeAt = HOME_DATES.filter((d) => txs.length > 0 && d >= txs[0]!.tradeDate && d <= txs.at(-1)!.tradeDate);
  const movements: SampleMovement[] = [];
  const posted: Flow[] = [];
  const events = [
    ...flows,
    ...[...firstTrade].map(([m, d]): Flow => ({ date: dayBefore(d), order: 0, delta: 0, month: m })),
    ...homeAt.map((d): Flow => ({ date: d, order: 2, delta: 0 })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order);

  let cash = 0;
  let n = 0;
  const buysAfter = (date: ISODate): number =>
    txs
      .filter((t) => t.type === 'BUY' && t.tradeDate > date && monthOf(t.tradeDate) === monthOf(date))
      .reduce((s, t) => s + Number(t.total.ccy), 0);
  for (const e of events) {
    if (e.order === 1) {
      cash += e.delta;
      posted.push(e);
      continue;
    }
    if (e.order === 0) {
      const need = buys.get(e.month!) ?? 0;
      if (cash >= need + BUFFER_USD) continue;
      const usd = Math.max(MIN_TOP_UP_USD, ceilTo(need + BUFFER_USD - cash, 100));
      const fx = bankRate(e.date, 1);
      movements.push({
        id: `sample-m${++n}`,
        date: e.date,
        kind: 'THB_TO_USD',
        amountUSD: String(usd),
        amountTHB: new Decimal(usd).mul(fx).toFixed(2),
        fx,
      });
      cash += usd;
      posted.push({ date: e.date, order: 0, delta: usd });
      continue;
    }
    const usd = Math.floor(Math.min(HOME_MAX_USD, cash - buysAfter(e.date) - HOME_KEEP_USD) / 100) * 100;
    if (usd < 1000) continue;
    const fx = bankRate(e.date, -1);
    movements.push({
      id: `sample-m${++n}`,
      date: e.date,
      kind: 'USD_TO_THB',
      amountUSD: String(usd),
      amountTHB: new Decimal(usd).mul(fx).toFixed(2),
      fx,
      home: true,
    });
    cash -= usd;
    posted.push({ date: e.date, order: 2, delta: -usd });
  }
  let run = 0;
  return { movements, balance: posted.map((f) => ({ date: f.date, cash: (run += f.delta) })) };
}

/**
 * The cash of the full plan with everything after `today` dropped. Computing it from the whole plan (not from the
 * trades up to `today`) keeps each month's top-ups the same whatever the date, and equal to the tour's Tax records.
 */
export function sampleCashUpTo(today: ISODate): SampleCash {
  const txs = sampleTransactions(SAMPLE_END);
  const full = sampleCash(txs, sampleDividends(SAMPLE_END, txs));
  return {
    movements: full.movements.filter((m) => m.date <= today),
    balance: full.balance.filter((b) => b.date <= today),
  };
}

function monthEnds(from: ISODate, to: ISODate): ISODate[] {
  const out: ISODate[] = [];
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7));
  for (;;) {
    const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    if (end > to) return out;
    out.push(end);
    if (++m > 12) {
      m = 1;
      y++;
    }
  }
}

/** The month-end statements (all months from the first trade up to `today`), as the importer would have stored them. */
export function sampleStatements(
  today: ISODate,
  txs: readonly Transaction[],
  dividends: readonly Dividend[],
  cash: SampleCash = sampleCashUpTo(today),
): SampleStatement[] {
  if (!txs.length) return [];
  const out: SampleStatement[] = [];
  const sorted = [...txs].sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));
  const lots = new Map<string, { units: Decimal; cost: Decimal }>();
  let ti = 0;
  for (const asOf of monthEnds(sorted[0]!.tradeDate, today)) {
    for (; ti < sorted.length && sorted[ti]!.tradeDate <= asOf; ti++) {
      const t = sorted[ti]!;
      const lot = lots.get(t.symbol) ?? { units: new Decimal(0), cost: new Decimal(0) };
      const units = new Decimal(t.units);
      if (t.type === 'SEL') {
        const left = lot.units.minus(units);
        lots.set(t.symbol, {
          units: left,
          cost: lot.units.isZero() ? new Decimal(0) : lot.cost.mul(left).div(lot.units),
        });
      } else {
        lots.set(t.symbol, { units: lot.units.plus(units), cost: lot.cost.plus(t.total.ccy) });
      }
    }
    const holdings: StatementHolding[] = [];
    let market = new Decimal(0);
    for (const [symbol, lot] of [...lots].sort(([a], [b]) => a.localeCompare(b))) {
      if (lot.units.lt('0.0000001')) continue;
      const price = new Decimal(samplePrice(symbol, asOf)).toDecimalPlaces(2);
      const value = lot.units.mul(price).toDecimalPlaces(2);
      market = market.plus(value);
      holdings.push({
        symbol,
        shares: lot.units.toFixed(7),
        avgCostUSD: lot.cost.div(lot.units).toFixed(4),
        priceUSD: price.toFixed(2),
        marketValueUSD: value.toFixed(2),
      });
    }
    const cashUSD = new Decimal(cashAt(cash, asOf)).toDecimalPlaces(2);
    const paid = dividends.filter((d) => d.payDate <= asOf);
    const gross = paid.reduce((s, d) => s.plus(d.grossUSD), new Decimal(0));
    const grossThb = paid.reduce((s, d) => s.plus(new Decimal(d.grossUSD).mul(d.fxAtPay ?? '0')), new Decimal(0));
    const statement: StatementSummary = {
      asOf,
      dividendsToDateUSD: gross.toFixed(2),
      dividendsToDateTHB: grossThb.toDecimalPlaces(2).toFixed(2),
      fxBot: samplePrice(SAMPLE_FX, asOf).toFixed(4),
      cashUSD: cashUSD.toFixed(2),
      totalUSD: market.plus(cashUSD).toFixed(2),
      holdings,
    };
    out.push({ docType: 'OFFSHORE_MONTHLY_STATEMENT', statement });
  }
  return out;
}

function cashAt(cash: SampleCash, date: ISODate): number {
  let v = 0;
  for (const p of cash.balance) {
    if (p.date > date) break;
    v = p.cash;
  }
  return v;
}
