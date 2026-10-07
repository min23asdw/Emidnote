import Decimal from 'decimal.js';
import type { DecStr } from '../types';
import { deltaTax, marginalRate, roomInBracket, type Bracket } from './brackets';

/** Scenario planner and optimizer (spec §7.5). */

const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
type Dec = InstanceType<typeof D>;
const ZERO = new D(0);
const str = (d: Dec): DecStr => d.toFixed();

export interface FillYear {
  year: number;
  /** Net income before this money: assessable − expenses − deductions, may be negative (unused deductions). */
  base: DecStr;
  brackets: readonly Bracket[];
  /** Must bring in at least this much this year. */
  min?: DecStr;
  /** At most this much this year; null/absent = no limit. */
  max?: DecStr | null;
}

export interface FillResult {
  years: { year: number; amount: DecStr; deltaTax: DecStr; marginalRate: DecStr }[];
  totalTax: DecStr;
  /** Part of the total that no year could take (every year at its max). */
  unplaced: DecStr;
  /** false when the minimums alone exceed the total. */
  feasible: boolean;
}

/**
 * Spread taxable income G over years to minimise Σ ΔTax. The tax is convex and piecewise linear, so filling the
 * cheapest bracket gap first (water-filling) is optimal; ties go to the earlier year.
 */
export function waterFill(years: readonly FillYear[], total: DecStr): FillResult {
  const amounts = years.map(() => ZERO);
  const cap = (i: number) => {
    const m = years[i]!.max;
    return m === null || m === undefined ? null : new D(m).minus(amounts[i]!);
  };
  let rest = new D(total);
  let feasible = true;
  years.forEach((y, i) => {
    const want = D.min(new D(y.min ?? 0), y.max == null ? new D(y.min ?? 0) : new D(y.max));
    const take = D.min(want, rest);
    if (take.lt(want)) feasible = false;
    amounts[i] = take;
    rest = rest.minus(take);
  });
  while (rest.gt(0)) {
    let best: { i: number; rate: Dec; step: Dec } | null = null;
    years.forEach((y, i) => {
      const c = cap(i);
      if (c !== null && c.lte(0)) return;
      const at = str(new D(y.base).plus(amounts[i]!));
      const rate = new D(marginalRate(at, y.brackets));
      const room = roomInBracket(at, y.brackets);
      let step = rest;
      if (room !== null) step = D.min(step, room);
      if (c !== null) step = D.min(step, c);
      if (!best || rate.lt(best.rate)) best = { i, rate, step };
    });
    if (!best) break;
    const { i, step } = best as { i: number; step: Dec };
    amounts[i] = amounts[i]!.plus(step);
    rest = rest.minus(step);
  }
  const out = years.map((y, i) => ({
    year: y.year,
    amount: str(amounts[i]!),
    deltaTax: deltaTax(y.base, str(amounts[i]!), y.brackets),
    marginalRate: marginalRate(str(new D(y.base).plus(amounts[i]!)), y.brackets),
  }));
  return {
    years: out,
    totalTax: str(out.reduce((s, y) => s.plus(y.deltaTax), ZERO)),
    unplaced: str(rest),
    feasible,
  };
}

export type ScenarioId = 'PRINCIPAL_FIRST' | 'PRO_RATA_NOW' | 'SPREAD' | 'LOSS_HARVEST_NET' | 'DONT_REMIT' | 'DRAFT_2Y';

export interface Scenario {
  id: ScenarioId;
  /** Runs on a rule that is not law (spec §7.5 item 5). */
  simulated: boolean;
  /** Relies on netting a loss, which the per-transaction reading may not allow (spec §7.5 item 3). */
  needsNetting: boolean;
  remittedTHB: DecStr;
  taxableTHB: DecStr;
  taxTHB: DecStr;
  /** tax ÷ remitted. */
  effectiveRate: DecStr;
  netCashTHB: DecStr;
  perYear?: FillResult['years'];
}

export interface PlanInput {
  /** Years from the first one on, each with its base net income and brackets (≥ 1). */
  years: readonly FillYear[];
  targetTHB: DecStr;
  /** Assumed THB per USD for the money still abroad. */
  fx: DecStr;
  /** SPREAD: at least this much must arrive in the first year (exempt money is used there first). */
  needNowTHB?: DecStr;
  /** PRE2024 + PRINCIPAL balances now (USD): bringing them in is not income. */
  exemptUSD: DecStr;
  /** GAIN + DIV + INTEREST balances now (USD): income when brought in. */
  incomeUSD: DecStr;
  /** Income of the first year and the one before it (USD): exempt under the draft 2-year rule. */
  recentIncomeUSD: DecStr;
  /** Losses that could be realized now (THB, positive). */
  unrealizedLossTHB: DecStr;
}

export interface Plan {
  /** What can actually be brought in: min(target, every pool). */
  remitTHB: DecStr;
  /** Target above what the pools hold. */
  shortTHB: DecStr;
  scenarios: Scenario[];
  /** Lowest tax among real (not simulated), conservative scenarios that bring in the full amount. */
  recommended: ScenarioId | null;
}

function scenario(
  id: ScenarioId,
  remitted: Dec,
  taxable: Dec,
  tax: Dec,
  extra: Partial<Pick<Scenario, 'simulated' | 'needsNetting' | 'perYear'>> = {},
): Scenario {
  return {
    id,
    simulated: extra.simulated ?? false,
    needsNetting: extra.needsNetting ?? false,
    remittedTHB: str(remitted),
    taxableTHB: str(taxable),
    taxTHB: str(tax),
    effectiveRate: remitted.gt(0) ? str(tax.div(remitted)) : '0',
    netCashTHB: str(remitted.minus(tax)),
    ...(extra.perYear ? { perYear: extra.perYear } : {}),
  };
}

/** Compare the strategies of spec §7.5 for bringing `targetTHB` into Thailand. */
export function planScenarios(input: PlanInput): Plan {
  const first = input.years[0];
  if (!first) throw new Error('planScenarios needs at least one year');
  const fx = new D(input.fx);
  const exempt = D.max(new D(input.exemptUSD), 0).mul(fx);
  const income = D.max(new D(input.incomeUSD), 0).mul(fx);
  const remit = D.min(D.max(new D(input.targetTHB), 0), exempt.plus(income));
  const tax1 = (x: Dec) => new D(deltaTax(first.base, str(x), first.brackets));

  const pfTaxable = D.max(0, remit.minus(exempt));
  const scenarios: Scenario[] = [scenario('PRINCIPAL_FIRST', remit, pfTaxable, tax1(pfTaxable))];

  const pool = exempt.plus(income);
  const prTaxable = pool.gt(0) ? remit.mul(income).div(pool) : ZERO;
  scenarios.push(scenario('PRO_RATA_NOW', remit, prTaxable, tax1(prTaxable)));

  if (input.years.length > 1) {
    const needNow = D.max(new D(input.needNowTHB ?? 0), 0);
    const minFirst = D.min(D.max(0, needNow.minus(exempt)), pfTaxable);
    const fill = waterFill(
      input.years.map((y, i) => (i === 0 ? { ...y, min: str(minFirst) } : y)),
      str(pfTaxable),
    );
    scenarios.push(scenario('SPREAD', remit, pfTaxable, new D(fill.totalTax), { perYear: fill.years }));
  }

  const loss = D.max(new D(input.unrealizedLossTHB), 0);
  if (loss.gt(0) && pfTaxable.gt(0)) {
    const t = D.max(0, pfTaxable.minus(loss));
    scenarios.push(scenario('LOSS_HARVEST_NET', remit, t, tax1(t), { needsNetting: true }));
  }

  scenarios.push(scenario('DONT_REMIT', ZERO, ZERO, ZERO));

  const recent = D.min(D.max(new D(input.recentIncomeUSD), 0).mul(fx), income);
  const draftTaxable = D.max(0, pfTaxable.minus(recent));
  scenarios.push(scenario('DRAFT_2Y', remit, draftTaxable, tax1(draftTaxable), { simulated: true }));

  const candidates = scenarios.filter((s) => !s.simulated && !s.needsNetting && new D(s.remittedTHB).eq(remit));
  const best = remit.gt(0)
    ? candidates.reduce<Scenario | null>((b, s) => (!b || new D(s.taxTHB).lt(b.taxTHB) ? s : b), null)
    : null;
  return {
    remitTHB: str(remit),
    shortTHB: str(D.max(0, new D(input.targetTHB).minus(remit))),
    scenarios,
    recommended: best?.id ?? null,
  };
}

/**
 * Spec §7.5 item 6: with US withholding at 15%, a dividend brought in while the marginal Thai rate is ≤ 15% costs
 * (almost) no extra tax, because the credit covers it.
 */
export function dividendCoveredByCredit(base: DecStr, brackets: readonly Bracket[], whtRate = '0.15'): boolean {
  return new D(marginalRate(base, brackets)).lte(whtRate);
}
