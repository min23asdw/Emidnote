import Decimal from 'decimal.js';
import type { DecStr, ISODate } from '../types';
import type { LedgerResult, RealizedMatch } from '../lots';
import type { AllocationPolicy, CashMovement, Dividend, ManualSplit, PoolKind } from './types';

/**
 * Remittance allocator (spec §7.3): a ledger of USD "pools" — money from before 2024, principal sent out since,
 * realized gains, dividends and interest per year — and, for every USD outflow, which pools it came from under an
 * allocation policy. Pure and chronological: an outflow can only draw on what existed by its date.
 */

const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_EVEN });
type Dec = InstanceType<typeof D>;
const ZERO = new D(0);
const str = (d: Dec): DecStr => d.toFixed();
/** Proportional shares are cut to 20 places so the parts add up exactly (as in lots.ts). */
const SHARE_DP = 20;

/** ป.161/2566 applies to income from 1 Jan 2024 (ป.162/2566 exempts what arose before). */
export const NEW_RULES_FROM = '2024-01-01';
export const RESIDENT_DAYS = 180;

export type ExemptReason = 'PRE2024' | 'PRINCIPAL' | 'NON_RESIDENT' | 'DRAFT_2Y' | 'NOT_REMITTED';

export interface AllocationPart {
  poolId: string;
  kind: PoolKind;
  /** The year the income arose (null for PRE2024 / PRINCIPAL). */
  sourceYear: number | null;
  usd: DecStr;
  /** usd × FX on the remittance date (spec §7.1: rate of the day the money comes in). */
  thb: DecStr;
  taxable: boolean;
  exempt?: ExemptReason;
  /** DIV: the gross dividend (before US withholding) and the withholding behind this net amount, in THB. */
  grossTHB?: DecStr;
  whtTHB?: DecStr;
  /** GAIN: the same part valued the other way, (proceedsTHB − costTHB) of the sales behind the pool (reference). */
  refGainTHB?: DecStr;
}

export type FxSource = 'MOVEMENT' | 'TABLE' | 'IMPLIED' | 'MISSING';

export interface Allocation {
  movementId: string;
  date: ISODate;
  year: number;
  /** true for money brought into Thailand; other outflows still use up pools but are not income here. */
  remittance: boolean;
  amountUSD: DecStr;
  fx: DecStr;
  fxSource: FxSource;
  parts: AllocationPart[];
  /** USD that no pool could cover (spec §7.3 invariant → ERROR). */
  shortfallUSD: DecStr;
}

export interface PoolState {
  id: string;
  kind: PoolKind;
  year: number | null;
  inUSD: DecStr;
  outUSD: DecStr;
  lossUSD: DecStr;
  balanceUSD: DecStr;
}

export type AllocWarning =
  | { kind: 'SHORTFALL'; movementId: string; usd: DecStr }
  | { kind: 'FX_MISSING'; movementId: string }
  | { kind: 'MANUAL_INCOMPLETE'; movementId: string; usd: DecStr }
  | { kind: 'MANUAL_EXCEEDS'; movementId: string; kindName: PoolKind; usd: DecStr }
  | { kind: 'NO_AMOUNT'; movementId: string };

/** Foreign income brought into Thailand in one calendar year — the input to that year's tax (spec §7.2). */
export interface YearForeign {
  year: number;
  remittedUSD: DecStr;
  remittedTHB: DecStr;
  pre2024THB: DecStr;
  principalTHB: DecStr;
  /** Taxable 40(4)(ช) gain at the remittance-day rate (the main figure, spec §7.3 note). */
  gainTHB: DecStr;
  /** The same gain from THB cost and proceeds (reference). */
  refGainTHB: DecStr;
  dividendNetTHB: DecStr;
  dividendGrossTHB: DecStr;
  dividendWhtTHB: DecStr;
  interestTHB: DecStr;
  /** Income brought in but not taxed: non-resident year, or the draft 2-year rule in simulation. */
  exemptIncomeTHB: DecStr;
  shortfallUSD: DecStr;
}

export interface AllocatorInput {
  movements: readonly CashMovement[];
  /** Realized matches from runLedger; only OFFSHORE ones are used (spec §7.1 scope). */
  matches: readonly RealizedMatch[];
  /** Sales with no purchase to match; proceeds count as gain unless `unmatchedCostUSD` gives a cost. */
  unmatched?: LedgerResult['unmatched'];
  unmatchedCostUSD?: Readonly<Record<string, DecStr>>;
  dividends: readonly Dividend[];
  /** Opening POOL_PRE2024 not covered by any listed movement (spec §7.3). */
  pre2024USD?: DecStr;
  policy: AllocationPolicy;
  manual?: Readonly<Record<string, ManualSplit>>;
  /** Net a loss against the same year's gains (spec §7.5 "net ได้"); false = conservative. */
  lossNetting?: boolean;
  /** Days in Thailand per year; a year that is missing counts as resident (conservative). */
  residentDays?: Readonly<Record<number, number | undefined>>;
  /** Simulate the draft rule: income brought in within its year or the next is exempt. Not law (spec §7.1). */
  draftTwoYear?: boolean;
  /** BOT rates by date, for outflows without their own rate. */
  fxByDate?: ReadonlyMap<ISODate, DecStr>;
}

export interface AllocatorResult {
  policy: AllocationPolicy;
  allocations: Allocation[];
  pools: PoolState[];
  byYear: YearForeign[];
  warnings: AllocWarning[];
}

interface Pool {
  id: string;
  kind: PoolKind;
  year: number | null;
  inUSD: Dec;
  outUSD: Dec;
  lossUSD: Dec;
  balance: Dec;
  /** DIV: cumulative gross / wht / net, to gross up a net part. GAIN: cumulative gain USD / THB. */
  gross: Dec;
  wht: Dec;
  net: Dec;
  gainTHB: Dec;
  gainUSD: Dec;
}

type Event =
  | { date: ISODate; rank: 0; id: string; kind: PoolKind; usd: Dec; gross?: Dec; wht?: Dec; gainTHB?: Dec }
  | { date: ISODate; rank: 1; id: string; usd: Dec }
  | { date: ISODate; rank: 2; id: string; movement: CashMovement };

const yearOf = (date: ISODate): number => Number(date.slice(0, 4));
const isPre2024 = (date: ISODate): boolean => date < NEW_RULES_FROM;

/** One realized gain or loss per sale (spec §7.1: per transaction), offshore only. */
function salesFrom(input: AllocatorInput): { id: string; date: ISODate; gainUSD: Dec; gainTHB: Dec }[] {
  const bySale = new Map<string, { id: string; date: ISODate; gainUSD: Dec; gainTHB: Dec }>();
  for (const m of input.matches) {
    if (m.market !== 'OFFSHORE') continue;
    const s = bySale.get(m.sellTxId) ?? { id: m.sellTxId, date: m.sellDate, gainUSD: ZERO, gainTHB: ZERO };
    bySale.set(m.sellTxId, { ...s, gainUSD: s.gainUSD.plus(m.gainCcy), gainTHB: s.gainTHB.plus(m.gainTHB) });
  }
  const out = [...bySale.values()];
  for (const u of input.unmatched ?? []) {
    if (u.market !== 'OFFSHORE') continue;
    const cost = new D(input.unmatchedCostUSD?.[u.txId] ?? 0);
    const gainUSD = new D(u.proceedsCcy).minus(cost);
    // THB reference: scale the THB proceeds by the share of USD proceeds that is gain.
    const proceeds = new D(u.proceedsCcy);
    const gainTHB = proceeds.isZero() ? ZERO : new D(u.proceedsTHB).mul(gainUSD).div(proceeds);
    out.push({ id: u.txId, date: u.sellDate, gainUSD, gainTHB });
  }
  return out;
}

function eventsFrom(input: AllocatorInput): Event[] {
  const ev: Event[] = [];
  for (const m of input.movements) {
    const usd = new D(m.amountUSD ?? 0);
    if (m.kind === 'THB_TO_USD' || m.kind === 'DEPOSIT_USD') {
      ev.push({ date: m.date, rank: 0, id: m.id, kind: isPre2024(m.date) ? 'PRE2024' : 'PRINCIPAL', usd });
    } else if (m.kind === 'INTEREST') {
      ev.push({ date: m.date, rank: 0, id: m.id, kind: isPre2024(m.date) ? 'PRE2024' : 'INTEREST', usd });
    } else if (m.kind === 'USD_TO_THB' || m.kind === 'WITHDRAW_USD') {
      ev.push({ date: m.date, rank: 2, id: m.id, movement: m });
    }
  }
  for (const s of salesFrom(input)) {
    if (s.gainUSD.gte(0)) {
      ev.push({
        date: s.date,
        rank: 0,
        id: s.id,
        kind: isPre2024(s.date) ? 'PRE2024' : 'GAIN',
        usd: s.gainUSD,
        gainTHB: s.gainTHB,
      });
    } else ev.push({ date: s.date, rank: 1, id: s.id, usd: s.gainUSD.neg() });
  }
  for (const d of input.dividends) {
    const net = new D(d.netUSD);
    ev.push({
      date: d.payDate,
      rank: 0,
      id: d.id,
      kind: isPre2024(d.payDate) ? 'PRE2024' : 'DIV',
      usd: net,
      gross: new D(d.grossUSD),
      wht: new D(d.whtUSD),
    });
  }
  // Same day: money in, then losses, then money out; ties by id so the result never depends on input order.
  return ev.sort((a, b) => a.date.localeCompare(b.date) || a.rank - b.rank || a.id.localeCompare(b.id));
}

const KIND_ORDER: Record<Exclude<AllocationPolicy, 'PRO_RATA' | 'MANUAL'>, PoolKind[]> = {
  PRE2024_FIRST_THEN_PRINCIPAL: ['PRE2024', 'PRINCIPAL', 'DIV', 'INTEREST', 'GAIN'],
  PRINCIPAL_FIRST: ['PRINCIPAL', 'PRE2024', 'DIV', 'INTEREST', 'GAIN'],
  GAINS_FIRST: ['GAIN', 'DIV', 'INTEREST', 'PRINCIPAL', 'PRE2024'],
};

/** Pools of the given kinds in order, oldest income year first within a kind. */
function ordered(pools: Iterable<Pool>, kinds: readonly PoolKind[]): Pool[] {
  const list = [...pools];
  return kinds.flatMap((k) => list.filter((p) => p.kind === k).sort((a, b) => (a.year ?? 0) - (b.year ?? 0)));
}

/** Take up to `amount` from pools in order; returns the takes and what is left over. Balances are not changed. */
function takeInOrder(
  pools: readonly Pool[],
  amount: Dec,
  avail: (p: Pool) => Dec = (p) => p.balance,
): { takes: [Pool, Dec][]; left: Dec } {
  let left = amount;
  const takes: [Pool, Dec][] = [];
  for (const p of pools) {
    if (left.lte(0)) break;
    const take = D.min(left, avail(p));
    if (take.gt(0)) {
      takes.push([p, take]);
      left = left.minus(take);
    }
  }
  return { takes, left };
}

/** PRO_RATA: each pool gives in proportion to its balance (spec §7.3, the most conservative split). */
function takeProRata(pools: readonly Pool[], amount: Dec): { takes: [Pool, Dec][]; left: Dec } {
  const live = pools.filter((p) => p.balance.gt(0));
  const total = live.reduce((s, p) => s.plus(p.balance), ZERO);
  if (total.lte(amount)) return { takes: live.map((p) => [p, p.balance]), left: amount.minus(total) };
  const shares = live.map(
    (p) => [p, amount.mul(p.balance).div(total).toDecimalPlaces(SHARE_DP, Decimal.ROUND_DOWN)] as [Pool, Dec],
  );
  // Rounding down leaves a few 1e-20 behind; give them to pools that still have room so the sum is exact.
  let rest = amount.minus(shares.reduce((s, [, v]) => s.plus(v), ZERO));
  const takes = shares.map(([p, v]) => {
    const extra = D.min(rest, p.balance.minus(v));
    rest = rest.minus(extra);
    return [p, v.plus(extra)] as [Pool, Dec];
  });
  return { takes: takes.filter(([, v]) => v.gt(0)), left: ZERO };
}

function fxFor(m: CashMovement, table?: ReadonlyMap<ISODate, DecStr>): { fx: Dec; source: FxSource } {
  if (m.fx && new D(m.fx).gt(0)) return { fx: new D(m.fx), source: 'MOVEMENT' };
  const t = table?.get(m.date);
  if (t && new D(t).gt(0)) return { fx: new D(t), source: 'TABLE' };
  if (m.amountTHB && m.amountUSD && new D(m.amountUSD).gt(0)) {
    return { fx: new D(m.amountTHB).div(m.amountUSD), source: 'IMPLIED' };
  }
  return { fx: ZERO, source: 'MISSING' };
}

const resident = (days: AllocatorInput['residentDays'], year: number): boolean => {
  const d = days?.[year];
  return d === undefined || d >= RESIDENT_DAYS;
};

function exemptionOf(input: AllocatorInput, pool: Pool, remitYear: number, remittance: boolean): ExemptReason | null {
  if (!remittance) return 'NOT_REMITTED';
  if (pool.kind === 'PRE2024') return 'PRE2024';
  if (pool.kind === 'PRINCIPAL') return 'PRINCIPAL';
  if (!resident(input.residentDays, pool.year!) || !resident(input.residentDays, remitYear)) return 'NON_RESIDENT';
  if (input.draftTwoYear && remitYear <= pool.year! + 1) return 'DRAFT_2Y';
  return null;
}

function partOf(input: AllocatorInput, pool: Pool, usd: Dec, fx: Dec, remitYear: number, remittance: boolean) {
  const exempt = exemptionOf(input, pool, remitYear, remittance);
  const part: AllocationPart = {
    poolId: pool.id,
    kind: pool.kind,
    sourceYear: pool.year,
    usd: str(usd),
    thb: str(usd.mul(fx)),
    taxable: exempt === null,
    ...(exempt ? { exempt } : {}),
  };
  if (pool.kind === 'DIV' && pool.net.gt(0)) {
    part.grossTHB = str(usd.mul(pool.gross).div(pool.net).mul(fx));
    part.whtTHB = str(usd.mul(pool.wht).div(pool.net).mul(fx));
  }
  if (pool.kind === 'GAIN' && pool.gainUSD.gt(0)) part.refGainTHB = str(usd.mul(pool.gainTHB).div(pool.gainUSD));
  return part;
}

function poolFor(pools: Map<string, Pool>, kind: PoolKind, year: number | null): Pool {
  const id = year === null ? kind : `${kind}_${year}`;
  let p = pools.get(id);
  if (!p) {
    p = {
      id,
      kind,
      year,
      inUSD: ZERO,
      outUSD: ZERO,
      lossUSD: ZERO,
      balance: ZERO,
      gross: ZERO,
      wht: ZERO,
      net: ZERO,
      gainTHB: ZERO,
      gainUSD: ZERO,
    };
    pools.set(id, p);
  }
  return p;
}

/** With netting: losses of a year that found no gain yet, and the pools that took them instead (audit fix). */
type LossCarry = Map<number, [Pool, Dec][]>;

/**
 * A loss shrinks the pools it came out of. Conservative: principal, then pre-2024 money, then (only if those are
 * empty) income pools, newest first. With netting, the same year's gains go first, and whatever they couldn't take
 * is carried so a later gain of that year still nets it.
 */
function absorbLoss(pools: Map<string, Pool>, date: ISODate, usd: Dec, netting: boolean, carry: LossCarry): void {
  const all = [...pools.values()];
  const year = yearOf(date);
  const sameYearGain = netting ? all.filter((p) => p.kind === 'GAIN' && p.year === year) : [];
  const income = all
    .filter((p) => p.kind !== 'PRINCIPAL' && p.kind !== 'PRE2024' && !sameYearGain.includes(p))
    .sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
  const order = [
    ...sameYearGain,
    ...all.filter((p) => p.kind === 'PRINCIPAL'),
    ...all.filter((p) => p.kind === 'PRE2024'),
    ...income,
  ];
  for (const [p, take] of takeInOrder(order, usd).takes) {
    p.balance = p.balance.minus(take);
    p.lossUSD = p.lossUSD.plus(take);
    if (netting && !sameYearGain.includes(p)) carry.set(year, [...(carry.get(year) ?? []), [p, take]]);
  }
}

/**
 * Netting must not depend on whether the loss or the gain came first in the year: a new gain takes over losses the
 * year carried, and the pools that held them get that money back. Every pool still satisfies in − out − loss = balance.
 */
function netCarried(carry: LossCarry, gain: Pool): void {
  const held = carry.get(gain.year!) ?? [];
  const left: [Pool, Dec][] = [];
  for (const [p, amount] of held) {
    const move = D.min(amount, gain.balance);
    if (move.gt(0)) {
      p.balance = p.balance.plus(move);
      p.lossUSD = p.lossUSD.minus(move);
      gain.balance = gain.balance.minus(move);
      gain.lossUSD = gain.lossUSD.plus(move);
    }
    if (amount.gt(move)) left.push([p, amount.minus(move)]);
  }
  carry.set(gain.year!, left);
}

/**
 * MANUAL: the user's USD per kind (oldest year first within a kind). Anything a kind can't cover, or that the user
 * left unassigned, follows the default order, and is reported.
 */
function manualTakes(
  pools: Map<string, Pool>,
  m: CashMovement,
  amount: Dec,
  split: ManualSplit | undefined,
  warnings: AllocWarning[],
): { takes: [Pool, Dec][]; left: Dec } {
  const used = new Map<Pool, Dec>();
  const avail = (p: Pool) => p.balance.minus(used.get(p) ?? ZERO);
  const reserve = (r: { takes: [Pool, Dec][] }) => {
    for (const [p, v] of r.takes) used.set(p, (used.get(p) ?? ZERO).plus(v));
  };
  let left = amount;
  for (const kind of KIND_ORDER.PRE2024_FIRST_THEN_PRINCIPAL) {
    const want = D.min(new D(split?.[kind] ?? 0), left);
    if (want.lte(0)) continue;
    const r = takeInOrder(ordered(pools.values(), [kind]), want, avail);
    reserve(r);
    left = left.minus(want).plus(r.left);
    if (r.left.gt(0)) warnings.push({ kind: 'MANUAL_EXCEEDS', movementId: m.id, kindName: kind, usd: str(r.left) });
  }
  if (left.gt(0)) {
    warnings.push({ kind: 'MANUAL_INCOMPLETE', movementId: m.id, usd: str(left) });
    const rest = takeInOrder(ordered(pools.values(), KIND_ORDER.PRE2024_FIRST_THEN_PRINCIPAL), left, avail);
    reserve(rest);
    left = rest.left;
  }
  return { takes: [...used], left };
}

function allocateOutflow(
  input: AllocatorInput,
  pools: Map<string, Pool>,
  m: CashMovement,
  warnings: AllocWarning[],
): Allocation {
  const amount = new D(m.amountUSD ?? 0);
  const remittance = m.kind === 'USD_TO_THB' && m.isRemittanceToThailand;
  const { fx, source } = fxFor(m, input.fxByDate);
  if (amount.lte(0)) warnings.push({ kind: 'NO_AMOUNT', movementId: m.id });
  if (source === 'MISSING' && remittance) warnings.push({ kind: 'FX_MISSING', movementId: m.id });

  const { takes, left } =
    input.policy === 'PRO_RATA'
      ? takeProRata([...pools.values()], amount)
      : input.policy === 'MANUAL'
        ? manualTakes(pools, m, amount, input.manual?.[m.id], warnings)
        : takeInOrder(ordered(pools.values(), KIND_ORDER[input.policy]), amount);

  const year = yearOf(m.date);
  const parts = takes.map(([p, usd]) => {
    p.balance = p.balance.minus(usd);
    p.outUSD = p.outUSD.plus(usd);
    return partOf(input, p, usd, fx, year, remittance);
  });
  if (left.gt(0)) warnings.push({ kind: 'SHORTFALL', movementId: m.id, usd: str(left) });
  return {
    movementId: m.id,
    date: m.date,
    year,
    remittance,
    amountUSD: str(amount),
    fx: str(fx),
    fxSource: source,
    parts,
    shortfallUSD: str(D.max(left, 0)),
  };
}

const sumOf = (parts: readonly AllocationPart[], pick: (p: AllocationPart) => DecStr | undefined): Dec =>
  parts.reduce((s, p) => s.plus(pick(p) ?? 0), ZERO);

/** Totals per remittance year: the foreign income that enters that year's return. */
export function summariseByYear(allocations: readonly Allocation[]): YearForeign[] {
  const years = [...new Set(allocations.filter((a) => a.remittance).map((a) => a.year))].sort((a, b) => a - b);
  return years.map((year) => {
    const as = allocations.filter((a) => a.remittance && a.year === year);
    const parts = as.flatMap((a) => a.parts);
    const taxable = (kind: PoolKind) => parts.filter((p) => p.kind === kind && p.taxable);
    const exempt = parts.filter((p) => !p.taxable && (p.kind === 'GAIN' || p.kind === 'DIV' || p.kind === 'INTEREST'));
    return {
      year,
      remittedUSD: str(as.reduce((s, a) => s.plus(a.amountUSD), ZERO)),
      remittedTHB: str(as.reduce((s, a) => s.plus(new D(a.amountUSD).mul(a.fx)), ZERO)),
      pre2024THB: str(
        sumOf(
          parts.filter((p) => p.kind === 'PRE2024'),
          (p) => p.thb,
        ),
      ),
      principalTHB: str(
        sumOf(
          parts.filter((p) => p.kind === 'PRINCIPAL'),
          (p) => p.thb,
        ),
      ),
      gainTHB: str(sumOf(taxable('GAIN'), (p) => p.thb)),
      refGainTHB: str(sumOf(taxable('GAIN'), (p) => p.refGainTHB)),
      dividendNetTHB: str(sumOf(taxable('DIV'), (p) => p.thb)),
      dividendGrossTHB: str(sumOf(taxable('DIV'), (p) => p.grossTHB)),
      dividendWhtTHB: str(sumOf(taxable('DIV'), (p) => p.whtTHB)),
      interestTHB: str(sumOf(taxable('INTEREST'), (p) => p.thb)),
      exemptIncomeTHB: str(sumOf(exempt, (p) => (p.kind === 'DIV' ? p.grossTHB : p.thb))),
      shortfallUSD: str(as.reduce((s, a) => s.plus(a.shortfallUSD), ZERO)),
    };
  });
}

/** Run the allocator over every movement, sale and dividend (spec §7.3). */
export function allocate(input: AllocatorInput): AllocatorResult {
  const pools = new Map<string, Pool>();
  const warnings: AllocWarning[] = [];
  const allocations: Allocation[] = [];
  const carry: LossCarry = new Map();
  const netting = input.lossNetting ?? false;
  const opening = new D(input.pre2024USD ?? 0);
  if (opening.gt(0)) {
    const p = poolFor(pools, 'PRE2024', null);
    p.inUSD = opening;
    p.balance = opening;
  }
  for (const e of eventsFrom(input)) {
    if (e.rank === 0) {
      const p = poolFor(pools, e.kind, e.kind === 'PRE2024' || e.kind === 'PRINCIPAL' ? null : yearOf(e.date));
      p.inUSD = p.inUSD.plus(e.usd);
      p.balance = p.balance.plus(e.usd);
      if (e.gross) {
        p.gross = p.gross.plus(e.gross);
        p.wht = p.wht.plus(e.wht ?? 0);
        p.net = p.net.plus(e.usd);
      }
      if (e.gainTHB) {
        p.gainUSD = p.gainUSD.plus(e.usd);
        p.gainTHB = p.gainTHB.plus(e.gainTHB);
      }
      if (netting && p.kind === 'GAIN') netCarried(carry, p);
    } else if (e.rank === 1) absorbLoss(pools, e.date, e.usd, netting, carry);
    else allocations.push(allocateOutflow(input, pools, e.movement, warnings));
  }
  return {
    policy: input.policy,
    allocations,
    pools: [...pools.values()]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((p) => ({
        id: p.id,
        kind: p.kind,
        year: p.year,
        inUSD: str(p.inUSD),
        outUSD: str(p.outUSD),
        lossUSD: str(p.lossUSD),
        balanceUSD: str(p.balance),
      })),
    byYear: summariseByYear(allocations),
    warnings,
  };
}

export const AUTO_POLICIES: readonly AllocationPolicy[] = [
  'PRE2024_FIRST_THEN_PRINCIPAL',
  'PRINCIPAL_FIRST',
  'PRO_RATA',
  'GAINS_FIRST',
];

/** Spec §7.3: every policy side by side (MANUAL too when the user has split something by hand). */
export function comparePolicies(input: Omit<AllocatorInput, 'policy'>): AllocatorResult[] {
  const policies = Object.keys(input.manual ?? {}).length > 0 ? [...AUTO_POLICIES, 'MANUAL' as const] : AUTO_POLICIES;
  return policies.map((policy) => allocate({ ...input, policy }));
}
