import type { ISODate } from '@/domain/types';
import type { TaxModel } from '@/domain/tax/model';
import type { PoolKind } from '@/domain/tax/types';
import { taxTable } from '@/domain/tax/brackets';
import { planScenarios } from '@/domain/tax/optimizer';

/**
 * The few Tax-page figures the Dashboard draws, as plain numbers (the whole offshore account, every filter aside).
 * Built in the dashboard worker from `buildTaxModel`: no tax rule is re-implemented here.
 */
export interface TaxDigest {
  /** Per tax year: the Thai tax the foreign income brought in added, after the foreign tax credit (THB). */
  years: { year: number; thaiTaxTHB: number; fx: number | null }[];
  /** Each remittance into Thailand, split by the pool it drew on (spec §7.3), oldest first. */
  remits: { date: ISODate; kind: PoolKind; usd: number; thb: number }[];
  /** Still abroad now: not income when brought home (pre-2024 + principal) and income (gain, dividends, interest). */
  abroadUSD: { exempt: number; income: number };
  /** THB per USD assumed for what is abroad: the last remittance's rate, else the last trade's. */
  fx: number | null;
  /** Estimate: extra Thai tax this year if everything still abroad came home today (planner, principal first). */
  latentTaxTHB: number | null;
}

type DigestInput = Pick<TaxModel, 'years' | 'allocation' | 'balances' | 'lastTradeFx'>;

const n = (v: string | null | undefined): number => (v ? Number(v) : 0);

function defaultFx(m: DigestInput): number | null {
  const last = [...m.allocation.allocations].reverse().find((a) => n(a.fx) > 0);
  if (last) return n(last.fx);
  return m.lastTradeFx ? n(m.lastTradeFx) : null;
}

function yearFx(m: DigestInput, year: number): number | null {
  const f = m.years.find((y) => y.year === year)?.foreign;
  return f && n(f.remittedUSD) > 0 ? n(f.remittedTHB) / n(f.remittedUSD) : null;
}

/** The planner's principal-first scenario for bringing everything home in the current year. */
function latentTax(m: DigestInput, today: ISODate, fx: number | null, exempt: number, income: number): number | null {
  if (income <= 0) return 0;
  const year = Number(today.slice(0, 4));
  const result = m.years.find((y) => y.year === year);
  if (fx === null || !result) return null;
  const plan = planScenarios({
    years: [{ year, base: result.planBase, brackets: taxTable(year).table.brackets }],
    targetTHB: String((exempt + income) * fx),
    fx: String(fx),
    exemptUSD: String(exempt),
    incomeUSD: String(income),
    recentIncomeUSD: '0',
  });
  const s = plan.scenarios.find((x) => x.id === 'PRINCIPAL_FIRST');
  return s ? n(s.taxTHB) : null;
}

export function digestTax(m: DigestInput, today: ISODate): TaxDigest {
  const b = m.balances;
  const exempt = n(b.PRE2024) + n(b.PRINCIPAL);
  const income = n(b.GAIN) + n(b.DIV) + n(b.INTEREST);
  const fx = defaultFx(m);
  return {
    years: m.years.map((y) => ({
      year: y.year,
      thaiTaxTHB: Math.max(0, n(y.main.foreignDeltaTax) - n(y.main.ftc.credit)),
      fx: yearFx(m, y.year),
    })),
    remits: m.allocation.allocations
      .filter((a) => a.remittance)
      .flatMap((a) => a.parts.map((p) => ({ date: a.date, kind: p.kind, usd: n(p.usd), thb: n(p.thb) })))
      .sort((x, y) => x.date.localeCompare(y.date)),
    abroadUSD: { exempt, income },
    fx,
    latentTaxTHB: latentTax(m, today, fx, exempt, income),
  };
}
