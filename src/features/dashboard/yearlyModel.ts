import type { ISODate, Transaction } from '@/domain/types';
import type { CashMovement } from '@/domain/tax/types';
import type { PnlModel } from './pnlModel';
import type { TaxDigest } from './taxDigest';
import type { Ccy, DividendModel, TurnoverModel } from './wealthModel';

/**
 * Per tax (calendar) year: an income statement (what came in, what went out) and the cost drag (what fees, the
 * exchange-rate spread and taxes took, as a share of the money in stocks). Plain numbers: these are only drawn.
 */

export interface IncomeYear {
  year: number;
  /** Realized trading result of that year's sales, net of their fees (≥ 0). */
  gain: number;
  /** The same when it is a loss (≤ 0). */
  loss: number;
  /** Gross dividends paid that year. */
  dividends: number;
  /** Interest received; 0 for a calendar year only partly inside the period. */
  interest: number;
  /**
   * Commission + VAT on that year's buys and sales: a reference only. Fees of the lots sold are already inside the
   * realized result (a buy fee may come from an earlier year), so they are not taken off the net again.
   */
  fees: number;
  /** US withholding on the dividends. */
  wht: number;
  /**
   * Estimated Thai tax on the foreign income brought in that year; null when the tax model has no figure or the
   * calendar year is only partly inside the period.
   */
  thaiTax: number | null;
  /** realized (fees already inside) + gross dividends + interest − withholding − Thai tax. */
  net: number;
}

export interface IncomeModel {
  years: IncomeYear[];
  /** The Thai tax column comes from the tax model (offshore, whole account, no ticker filter). */
  taxKnown: boolean;
}

export interface CostDragModel {
  years: number[];
  fees: number[];
  fxSpread: number[];
  wht: number[];
  thaiTax: number[];
  total: number[];
  /** Average month-end net capital in stocks that year (the turnover chart's denominator). */
  capital: number[];
  /** total ÷ capital; null when nothing was in stocks. */
  pct: (number | null)[];
}

const num = (v: string | null | undefined): number => (v ? Number(v) : 0);
const yearOf = (d: string) => Number(d.slice(0, 4));

function addTo(map: Map<number, number>, year: number, v: number): void {
  map.set(year, (map.get(year) ?? 0) + v);
}

/** A movement's amount in the display currency: its own THB amount or rate first, else the fallback rate. */
export function movementAmount(m: CashMovement, currency: Ccy, fallbackFx: number | null): number {
  const usd = m.amountUSD ? Number(m.amountUSD) : null;
  const thb = m.amountTHB ? Number(m.amountTHB) : null;
  const fx = m.fx ? Number(m.fx) : fallbackFx;
  if (currency === 'USD') return usd ?? (thb !== null && fx ? thb / fx : 0);
  return thb ?? (usd !== null && fx ? usd * fx : 0);
}

export interface IncomeInput {
  trades: readonly Transaction[];
  amount: (t: Transaction) => number;
  currency: Ccy;
  sells: PnlModel['sells'];
  dividends: Pick<DividendModel, 'months' | 'gross' | 'wht'>;
  /** Cash movements (INTEREST rows are used); empty with a ticker filter or the Thai market. */
  movements: readonly CashMovement[];
  /** Null with a ticker filter or the Thai market (the tax model is the whole offshore account). */
  tax: TaxDigest | null;
  fallbackFx: number | null;
  from?: ISODate;
  to?: ISODate;
  /** Today: a period ending today counts the current calendar year as full. */
  today?: ISODate;
}

const inPeriod = (d: ISODate, from?: ISODate, to?: ISODate) => (!from || d >= from) && (!to || d <= to);

/** The whole calendar year is inside [from, to]; a period ending today counts the current year as full. */
export function fullYearIn(year: number, from?: ISODate, to?: ISODate, today?: ISODate): boolean {
  const startsIn = !from || from <= `${year}-01-01`;
  const endsIn = !to || to >= `${year}-12-31` || (!!today && to >= today && yearOf(today) === year);
  return startsIn && endsIn;
}

function thaiTaxOf(tax: TaxDigest, year: number, currency: Ccy, fallbackFx: number | null): number | null {
  const y = tax.years.find((x) => x.year === year);
  if (!y) return null;
  if (currency === 'THB') return y.thaiTaxTHB;
  const fx = y.fx ?? tax.fx ?? fallbackFx;
  return fx ? y.thaiTaxTHB / fx : null;
}

export function buildIncome(p: IncomeInput): IncomeModel {
  const realized = new Map<number, number>();
  const fees = new Map<number, number>();
  const divs = new Map<number, number>();
  const wht = new Map<number, number>();
  const interest = new Map<number, number>();
  for (const s of p.sells) addTo(realized, yearOf(s.date), s.gain);
  for (const t of p.trades) {
    if (t.type !== 'BUY' && t.type !== 'SEL') continue;
    addTo(fees, yearOf(t.tradeDate), num(p.currency === 'THB' ? t.feeInclVat.thb : t.feeInclVat.ccy));
  }
  p.dividends.months.forEach((m, i) => {
    addTo(divs, yearOf(m), p.dividends.gross[i] ?? 0);
    addTo(wht, yearOf(m), p.dividends.wht[i] ?? 0);
  });
  const full = (year: number) => fullYearIn(year, p.from, p.to, p.today);
  for (const m of p.movements) {
    if (m.kind !== 'INTEREST' || !inPeriod(m.date, p.from, p.to) || !full(yearOf(m.date))) continue;
    addTo(interest, yearOf(m.date), movementAmount(m, p.currency, p.fallbackFx));
  }
  // A year whose only line is Thai tax (money brought home, nothing traded) still shows that tax.
  const taxYears = (p.tax?.years ?? []).filter((y) => y.thaiTaxTHB > 0 && full(y.year)).map((y) => y.year);
  const years = [
    ...new Set([...realized.keys(), ...fees.keys(), ...divs.keys(), ...interest.keys(), ...taxYears]),
  ].sort((a, b) => a - b);
  const rows = years.map((year): IncomeYear => {
    const trading = realized.get(year) ?? 0;
    const thaiTax = p.tax && full(year) ? thaiTaxOf(p.tax, year, p.currency, p.fallbackFx) : null;
    const d = divs.get(year) ?? 0;
    const w = wht.get(year) ?? 0;
    const i = interest.get(year) ?? 0;
    return {
      year,
      gain: Math.max(0, trading),
      loss: Math.min(0, trading),
      dividends: d,
      interest: i,
      fees: fees.get(year) ?? 0,
      wht: w,
      thaiTax,
      net: trading + d + i - w - (thaiTax ?? 0),
    };
  });
  return { years: rows, taxKnown: p.tax !== null };
}

/**
 * The exchange-rate spread paid per year: on a buy, THB paid − USD × the BOT reference rate printed on that day's
 * note; on a sale, USD × BOT − THB received. Trades with no BOT rate on their date are left out.
 */
export function fxSpreadOf(
  trades: readonly Transaction[],
  bot: ReadonlyMap<ISODate, number>,
  currency: Ccy,
): Map<number, number> {
  const out = new Map<number, number>();
  for (const t of trades) {
    if (t.market !== 'OFFSHORE' || (t.type !== 'BUY' && t.type !== 'SEL') || t.gross.thb === null) continue;
    const rate = bot.get(t.tradeDate);
    if (!rate) continue;
    const usd = Math.abs(num(t.gross.ccy));
    const thb = Math.abs(num(t.gross.thb));
    const spreadTHB = t.type === 'BUY' ? thb - usd * rate : usd * rate - thb;
    addTo(out, yearOf(t.tradeDate), currency === 'THB' ? spreadTHB : spreadTHB / rate);
  }
  return out;
}

export interface CostDragInput {
  income: IncomeModel;
  spread: ReadonlyMap<number, number>;
  capital: Pick<TurnoverModel, 'years' | 'capital'>;
}

export function buildCostDrag(p: CostDragInput): CostDragModel {
  const years = [...new Set([...p.income.years.map((y) => y.year), ...p.spread.keys()])].sort((a, b) => a - b);
  const row = (y: number) => p.income.years.find((x) => x.year === y);
  const fees = years.map((y) => row(y)?.fees ?? 0);
  const fxSpread = years.map((y) => p.spread.get(y) ?? 0);
  const wht = years.map((y) => row(y)?.wht ?? 0);
  const thaiTax = years.map((y) => row(y)?.thaiTax ?? 0);
  const total = years.map((_, i) => fees[i]! + fxSpread[i]! + wht[i]! + thaiTax[i]!);
  const capital = years.map((y) => p.capital.capital[p.capital.years.indexOf(y)] ?? 0);
  return {
    years,
    fees,
    fxSpread,
    wht,
    thaiTax,
    total,
    capital,
    pct: total.map((v, i) => (capital[i]! > 0 ? v / capital[i]! : null)),
  };
}
