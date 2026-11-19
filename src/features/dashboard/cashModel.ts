import type { ISODate, Transaction } from '@/domain/types';
import type { CashMovement, PoolKind } from '@/domain/tax/types';
import type { TaxDigest } from './taxDigest';
import type { BalanceModel, Ccy, DividendModel } from './wealthModel';
import { movementAmount } from './yearlyModel';

/**
 * Money in and out of the offshore account per month, how much of it sat idle as cash, and how much has been brought
 * into Thailand (by allocator pool) against what is still abroad. Plain numbers: these are only drawn.
 */

export interface CashFlowModel {
  months: string[];
  /** In (≥ 0). */
  deposits: number[];
  sales: number[];
  dividends: number[];
  /** Out (≤ 0). */
  buys: number[];
  withdrawals: number[];
  remitted: number[];
  /** Cash ÷ (cash + holdings) at that month's statement; null without one. */
  idle: (number | null)[];
  /** Any deposit or withdrawal was recorded (else only trades and dividends are drawn). */
  hasMovements: boolean;
}

export interface RemitModel {
  months: string[];
  /** Cumulative amount brought in, per pool that has any. */
  pools: { kind: PoolKind; data: number[] }[];
  /** Still abroad now, in the display currency (valued at the digest's rate in THB). */
  abroad: { exempt: number; income: number } | null;
  /** Estimate: tax if every remaining gain came home today, in the display currency. */
  latentTax: number | null;
  latentTaxTHB: number | null;
  /** Hidden by a ticker filter: remittances belong to the whole offshore account. */
  filtered: boolean;
}

const month = (d: ISODate) => d.slice(0, 7);

function monthsBetween(first: string, last: string): string[] {
  const out: string[] = [];
  let [y, m] = first.split('-').map(Number) as [number, number];
  const [ly, lm] = last.split('-').map(Number) as [number, number];
  while (y < ly || (y === ly && m <= lm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    if (++m === 13) {
      y++;
      m = 1;
    }
  }
  return out;
}

export interface CashFlowInput {
  trades: readonly Transaction[];
  amount: (t: Transaction) => number;
  currency: Ccy;
  /** Movements inside the period; empty with a ticker filter (they are not tied to a ticker). */
  movements: readonly CashMovement[];
  dividends: Pick<DividendModel, 'months' | 'net'>;
  balance: Pick<BalanceModel, 'dates' | 'cash' | 'holdings'>;
  fallbackFx: number | null;
}

export type FlowKey = 'deposits' | 'sales' | 'dividends' | 'buys' | 'withdrawals' | 'remitted';

/** USD-side movements only: THB-side rows (Dime! Save) never touch the offshore account. */
export function flowOf(m: CashMovement): FlowKey | null {
  if (m.kind === 'THB_TO_USD' || m.kind === 'DEPOSIT_USD') return 'deposits';
  if (m.kind === 'USD_TO_THB') return m.isRemittanceToThailand ? 'remitted' : 'withdrawals';
  if (m.kind === 'WITHDRAW_USD') return 'withdrawals';
  return null;
}

export function buildCashFlow(p: CashFlowInput): CashFlowModel {
  const entries: { m: string; key: FlowKey; v: number }[] = [];
  for (const t of p.trades) {
    if (t.type === 'BUY') entries.push({ m: month(t.tradeDate), key: 'buys', v: -Math.abs(p.amount(t)) });
    if (t.type === 'SEL') entries.push({ m: month(t.tradeDate), key: 'sales', v: Math.abs(p.amount(t)) });
  }
  const moves = p.movements.flatMap((x) => {
    const key = flowOf(x);
    if (!key) return [];
    const v = Math.abs(movementAmount(x, p.currency, p.fallbackFx));
    return [{ m: month(x.date), key, v: key === 'deposits' ? v : -v }];
  });
  entries.push(...moves);
  p.dividends.months.forEach((m, i) => entries.push({ m, key: 'dividends', v: p.dividends.net[i] ?? 0 }));
  const empty: CashFlowModel = {
    months: [],
    deposits: [],
    sales: [],
    dividends: [],
    buys: [],
    withdrawals: [],
    remitted: [],
    idle: [],
    hasMovements: false,
  };
  if (!entries.length) return empty;
  const sorted = entries.map((e) => e.m).sort();
  const months = monthsBetween(sorted[0]!, sorted.at(-1)!);
  const index = new Map(months.map((m, i) => [m, i]));
  const series = (key: FlowKey) => {
    const out = months.map(() => 0);
    for (const e of entries) if (e.key === key) out[index.get(e.m)!]! += e.v;
    return out;
  };
  const idleBy = new Map<string, number>();
  p.balance.dates.forEach((d, i) => {
    const cash = p.balance.cash[i] ?? 0;
    const all = cash + (p.balance.holdings[i] ?? 0);
    if (all > 0) idleBy.set(month(d), cash / all);
  });
  return {
    months,
    deposits: series('deposits'),
    sales: series('sales'),
    dividends: series('dividends'),
    buys: series('buys'),
    withdrawals: series('withdrawals'),
    remitted: series('remitted'),
    idle: months.map((m) => idleBy.get(m) ?? null),
    hasMovements: moves.length > 0,
  };
}

const POOL_ORDER: readonly PoolKind[] = ['PRE2024', 'PRINCIPAL', 'GAIN', 'DIV', 'INTEREST'];

/** Remittances up to `to`, cumulative per pool and month; what is abroad and the latent tax from the tax digest. */
export function buildRemit(tax: TaxDigest | null, currency: Ccy, to: ISODate): RemitModel {
  if (!tax) return { months: [], pools: [], abroad: null, latentTax: null, latentTaxTHB: null, filtered: false };
  const remits = tax.remits.filter((r) => r.date <= to);
  const months = remits.length ? monthsBetween(month(remits[0]!.date), month(remits.at(-1)!.date)) : [];
  const index = new Map(months.map((m, i) => [m, i]));
  const pools = POOL_ORDER.flatMap((kind) => {
    const mine = remits.filter((r) => r.kind === kind);
    if (!mine.length) return [];
    const per = months.map(() => 0);
    for (const r of mine) per[index.get(month(r.date))!]! += currency === 'THB' ? r.thb : r.usd;
    let run = 0;
    return [{ kind, data: per.map((v) => (run += v)) }];
  });
  const fx = tax.fx;
  const toCcy = (usd: number) => (currency === 'USD' ? usd : fx ? usd * fx : null);
  const exempt = toCcy(tax.abroadUSD.exempt);
  const income = toCcy(tax.abroadUSD.income);
  const latent =
    tax.latentTaxTHB === null ? null : currency === 'THB' ? tax.latentTaxTHB : fx ? tax.latentTaxTHB / fx : null;
  return {
    months,
    pools,
    abroad: exempt === null || income === null ? null : { exempt, income },
    latentTax: latent,
    latentTaxTHB: tax.latentTaxTHB,
    filtered: false,
  };
}
