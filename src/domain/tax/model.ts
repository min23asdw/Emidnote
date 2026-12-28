import { D, type Dec, ZERO, str } from '@/domain/decimal';
import type { DecStr, ISODate, Transaction } from '../types';
import { runLedger, type LedgerResult } from '../lots';
import { estimatePrincipal, type PrincipalEstimate } from './principalEstimate';
import { salesReport, type SalesReport } from './salesReport';
import { runCrossChecks, type CrossChecks } from '../checks';
import { hashString } from '@/lib/hash';
import { adjustForCorporateActions, type CorporateAction } from '../corporateActions';
import { isCovered, movementsFromDeposits, type DepositInput, type DepositReport } from './depositStatements';
import { dividendsFromStatements, type StatementDividends, type StatementPoint } from './statementDividends';
import { allocate, comparePolicies, RESIDENT_DAYS, type AllocatorResult, type YearForeign } from './allocator';
import { taxTable } from './brackets';
import { baseNetUnfloored, computeTax, NO_FOREIGN, type TaxComputation } from './income';
import type { CashMovement, Dividend, PoolKind, TaxSettings, TaxYear, ThaiDividend } from './types';
import { compareThaiOptions, returnIncome, thaiYearResult, thaiYearTotals, type ThaiYearResult } from './thaiDividends';

/** Everything the Tax page shows, from stored records, in one pure call (spec §7). */

export interface TaxModelInput {
  transactions: readonly Transaction[];
  movements: readonly CashMovement[];
  /** Dividends entered by hand. */
  dividends: readonly Dividend[];
  /** Dividends from Thai companies, entered by hand (taxed in the year paid, never through the allocator). */
  thaiDividends?: readonly ThaiDividend[];
  /** M6: monthly statement summaries; their running dividend total fills in what was not entered by hand. */
  statements?: readonly StatementPoint[];
  /** M9: KKP deposit statements (Dime! Save / FCD); their cash movements are derived here. */
  depositStatements?: readonly DepositInput[];
  taxYears: readonly TaxYear[];
  settings: TaxSettings;
  /** Session-only simulation of the draft rule (spec §7.1); never stored. */
  draftTwoYear: boolean;
  fxByDate?: ReadonlyMap<ISODate, DecStr>;
  today: ISODate;
}

export interface TaxYearResult {
  year: number;
  /** The bracket table is borrowed from another year (spec §7.2: check every year). */
  tableAssumed: boolean;
  record: TaxYear;
  /** Thai (SET) dividends of the year, the option chosen and both options compared. */
  thai: ThaiYearResult;
  /** null = days not entered (treated as resident). */
  resident: boolean | null;
  foreign: YearForeign | null;
  /** Gain valued at the remittance-day rate (spec §7.3 main figure). */
  main: TaxComputation;
  /** Gain from THB cost and proceeds (reference). */
  reference: TaxComputation;
  /** Net income before foreign income (may be negative). */
  baseNet: DecStr;
  /**
   * What more money brought in this year stacks on: baseNet + the taxable foreign income already brought in that
   * year. Planning on baseNet alone understated the tax (audit: 4,500 shown where 42,000 was due).
   */
  planBase: DecStr;
}

export interface TaxModel {
  /** Principal sent out: recorded THB→USD transfers, or estimated from purchases when there are none. */
  principal: PrincipalSummary;
  /** Every offshore sale with its cost, rates and invoices, and a yearly summary. */
  sales: SalesReport;
  /** Hand-entered dividends plus statement estimates, by pay date: what the allocator used. */
  dividends: Dividend[];
  /** M7: the movements the allocator used, estimated principal included, by date (the tax pack's cash-flow table). */
  movements: CashMovement[];
  statementDividends: StatementDividends;
  /** M9: what the deposit statements gave, and what they left out. */
  deposits: DepositReport;
  /** M9: the movements derived from deposit statements (read-only rows on the page). */
  depositMovements: CashMovement[];
  /** M9: notes vs monthly statements vs deposit statements. */
  crossChecks: CrossChecks;
  /** M9: splits and ticker changes read from the monthly statements and applied to the ledger. */
  corporateActions: CorporateAction[];
  ledger: LedgerResult;
  allocation: AllocatorResult;
  comparison: AllocatorResult[];
  years: TaxYearResult[];
  /** Pool balances now, by kind (USD). */
  balances: Record<PoolKind, DecStr>;
  /**
   * Per listed year: income of that year and the one before still held abroad (USD), for the draft-rule scenario.
   * Plain data (not a function) so the model can come back from the tax worker.
   */
  recentIncomeUSD: Record<number, DecStr>;
  /** THB per USD of the latest offshore trade: the planner's default rate when nothing has been sent home. */
  lastTradeFx: DecStr | null;
  /** Year of the first counted Thai-market trade; null = none. Drives the "no Thai dividends entered" notice. */
  firstThaiTradeYear: number | null;
  /** Offshore option sales: income class to check (spec §7.1). */
  hasOptionGains: boolean;
  /** Sold shares that were free rewards (spec §7.3). */
  hasZeroCostRewardSales: boolean;
}

export interface PrincipalSummary extends Omit<PrincipalEstimate, 'deposits'> {
  /** ESTIMATE when any part is estimated (M9: possibly only the days no statement covers). */
  source: 'RECORDED' | 'ESTIMATE';
  /** M9: the estimated part of the totals; the rest is recorded (statements or the user's own rows). */
  estimatedUSD: DecStr;
  estimatedTHB: DecStr;
}

/** Totals of the transfers the user recorded (THB at the rate entered, else the THB amount). */
function summariseRecorded(inflows: readonly CashMovement[]): Omit<PrincipalEstimate, 'deposits'> {
  const years = new Map<number, { usd: Dec; thb: Dec }>();
  for (const m of inflows) {
    const usd = new D(m.amountUSD ?? 0);
    const thb = m.amountTHB ? new D(m.amountTHB) : m.fx ? usd.mul(m.fx) : new D(0);
    const y = Number(m.date.slice(0, 4));
    const cur = years.get(y) ?? { usd: ZERO, thb: ZERO };
    years.set(y, { usd: cur.usd.plus(usd), thb: cur.thb.plus(thb) });
  }
  const list = [...years].sort(([a], [b]) => a - b);
  const total = list.reduce((s, [, v]) => ({ usd: s.usd.plus(v.usd), thb: s.thb.plus(v.thb) }), {
    usd: ZERO,
    thb: ZERO,
  });
  return {
    totalUSD: str(total.usd),
    totalTHB: str(total.thb),
    byYear: list.map(([year, v]) => ({ year, usd: str(v.usd), thb: str(v.thb) })),
  };
}

function firstThaiYear(transactions: readonly Transaction[]): number | null {
  // Fund units pay no SET dividends, so they do not raise the "no Thai dividends entered" notice.
  const dates = transactions
    .filter((t) => !t.excludedReason && t.market === 'TH' && t.instrument !== 'FUND')
    .map((t) => t.tradeDate);
  return dates.length ? Number(dates.reduce((a, b) => (a < b ? a : b)).slice(0, 4)) : null;
}

export const emptyTaxYear = (year: number): TaxYear => ({ year, otherIncome: [], deductions: [] });

function yearsOf(input: TaxModelInput, allocation: AllocatorResult, saleDates: readonly string[]): number[] {
  const ys = new Set<number>([Number(input.today.slice(0, 4))]);
  for (const y of allocation.byYear) ys.add(y.year);
  // Years with a sale too, so their sales and gains can be looked at even before anything came home.
  for (const d of saleDates) ys.add(Number(d.slice(0, 4)));
  for (const r of input.taxYears) ys.add(r.year);
  for (const d of input.thaiDividends ?? []) ys.add(Number(d.payDate.slice(0, 4)));
  return [...ys].filter((y) => y >= 2024).sort((a, b) => a - b);
}

/**
 * `memo` (optional) keeps the FIFO/average ledger between calls for the same transactions: it depends only on them
 * and the cost method, and it is the largest cost (performance audit: 379 ms of 617 at 20,000 rows). The caller
 * must drop the memo when the transactions change.
 */
export function buildTaxModel(input: TaxModelInput, memo?: Map<string, unknown>): TaxModel {
  const offshore = input.transactions.filter((t) => !t.excludedReason && t.market === 'OFFSHORE');
  // M9: splits and ticker changes the notes never mention, from the monthly statements (corporateActions.ts).
  const ignored = input.settings.ignoredCorporateActions ?? [];
  const actionsKey = `actions:${ignored.join(',')}`;
  const adjusted =
    (memo?.get(actionsKey) as ReturnType<typeof adjustForCorporateActions> | undefined) ??
    adjustForCorporateActions(input.statements ?? [], offshore, new Set(ignored));
  memo?.set(actionsKey, adjusted);
  const ledgerKey = `ledger:${input.settings.costMethod}:${ignored.join(',')}`;
  const ledger =
    (memo?.get(ledgerKey) as LedgerResult | undefined) ??
    runLedger({ transactions: adjusted.transactions, splits: adjusted.splits, method: input.settings.costMethod });
  memo?.set(ledgerKey, ledger);
  const fromStatements = dividendsFromStatements(input.statements ?? [], input.dividends);
  const dividends = [...input.dividends, ...fromStatements.estimates].sort((a, b) =>
    a.payDate.localeCompare(b.payDate),
  );
  // M9: movements read from deposit statements count like recorded ones.
  // Performance audit: depends only on the documents, which the caller's memo is dropped with.
  const deposits =
    (memo?.get('deposits') as ReturnType<typeof movementsFromDeposits> | undefined) ??
    movementsFromDeposits(input.depositStatements ?? [], offshore);
  memo?.set('deposits', deposits);
  const stored = [...input.movements, ...deposits.movements];
  // Principal: the user's own THB→USD transfers when there are any, else estimated from purchases (user feedback).
  // M9: a statement covers a known period, so the estimate still fills the days outside it. A transfer typed or
  // imported by hand has no such period, so it still replaces the whole estimate (M6 rule).
  const isInflow = (m: CashMovement) => m.kind === 'THB_TO_USD' || m.kind === 'DEPOSIT_USD';
  const handInflows = input.movements.filter(isInflow);
  const estimated =
    handInflows.length === 0
      ? estimatePrincipal(offshore, dividends, stored).deposits.filter(
          (d) => !isCovered(d.date, deposits.report.covered),
        )
      : [];
  const movements = [...stored, ...estimated];
  const estimatedPart = summariseRecorded(estimated);
  const principal: PrincipalSummary = {
    source: estimated.length > 0 ? 'ESTIMATE' : 'RECORDED',
    ...summariseRecorded(movements.filter(isInflow)),
    estimatedUSD: estimatedPart.totalUSD,
    estimatedTHB: estimatedPart.totalTHB,
  };
  const residentDays = Object.fromEntries(input.taxYears.map((y) => [y.year, y.residentDays]));
  const common = {
    movements,
    matches: ledger.matches,
    unmatched: ledger.unmatched,
    unmatchedCostUSD: input.settings.unmatchedCostUSD,
    dividends,
    pre2024USD: input.settings.pre2024USD,
    manual: input.settings.manual,
    lossNetting: input.settings.lossNetting,
    residentDays,
    draftTwoYear: input.draftTwoYear,
    ...(input.fxByDate ? { fxByDate: input.fxByDate } : {}),
  };
  const allocation = allocate({ ...common, policy: input.settings.policy });
  const comparison = comparePolicies(common);

  const years = yearsOf(
    input,
    allocation,
    // sales with no matching purchase count too (the real files have one)
    [...ledger.matches, ...ledger.unmatched].filter((m) => m.market === 'OFFSHORE').map((m) => m.sellDate),
  ).map((year): TaxYearResult => {
    const { table, assumed } = taxTable(year);
    const record = input.taxYears.find((r) => r.year === year) ?? emptyTaxYear(year);
    const foreign = allocation.byYear.find((y) => y.year === year) ?? null;
    const f = foreign ?? { ...NO_FOREIGN, refGainTHB: '0' };
    // Thai dividends: INCLUDE adds gross + credit as 40(4) with credit + WHT withheld; FINAL leaves them out.
    const totals = thaiYearTotals(input.thaiDividends ?? [], year);
    const option = record.thaiDividendOption ?? 'FINAL';
    const thai = thaiYearResult(
      option,
      totals,
      compareThaiOptions({
        table,
        otherIncome: record.otherIncome,
        deductions: record.deductions,
        foreign: f,
        gainSection: input.settings.gainSection,
        totals,
      }),
    );
    const otherIncome = returnIncome(record.otherIncome, thai);
    const base = { table, otherIncome, deductions: record.deductions };
    const main = computeTax({ ...base, gainSection: input.settings.gainSection, foreign: f });
    const baseNet = baseNetUnfloored(table, otherIncome, record.deductions);
    const reference = computeTax({
      ...base,
      gainSection: input.settings.gainSection,
      foreign: { ...f, gainTHB: f.refGainTHB },
    });
    return {
      year,
      tableAssumed: assumed,
      record,
      thai,
      resident: record.residentDays === undefined ? null : record.residentDays >= RESIDENT_DAYS,
      foreign,
      main,
      reference,
      baseNet,
      planBase: str(new D(baseNet).plus(main.assessable.total).minus(main.assessable.other)),
    };
  });

  const balances = { PRE2024: ZERO, PRINCIPAL: ZERO, GAIN: ZERO, DIV: ZERO, INTEREST: ZERO };
  for (const p of allocation.pools) balances[p.kind] = balances[p.kind].plus(p.balanceUSD);
  const recentIncomeUSD = Object.fromEntries(
    years.map((y) => [
      y.year,
      str(
        allocation.pools
          .filter((p) => p.kind !== 'PRE2024' && p.kind !== 'PRINCIPAL' && p.year !== null && p.year >= y.year - 1)
          .reduce((s, p) => s.plus(p.balanceUSD), ZERO),
      ),
    ]),
  );
  const lastTrade = offshore
    .filter((t) => t.impliedFx)
    .reduce<Transaction | null>((b, t) => (!b || t.tradeDate >= b.tradeDate ? t : b), null);

  // The cross-checks change with the documents and the user's own movements only: not on every settings save.
  const crossChecksOf = (): CrossChecks => {
    const key = `checks:${hashString(JSON.stringify(input.movements))}`;
    const hit = memo?.get(key) as CrossChecks | undefined;
    if (hit) return hit;
    const c = runCrossChecks({
      statements: input.statements ?? [],
      transactions: offshore,
      movements: stored,
      depositMovements: deposits.movements,
      deposits: deposits.report,
      holdings: adjusted.check,
    });
    memo?.set(key, c);
    return c;
  };
  const sold = new Set(ledger.matches.map((m) => m.lotId));
  const sales = salesReport({
    ledger,
    transactions: offshore,
    newMoney: principal,
    unmatchedCostUSD: input.settings.unmatchedCostUSD,
  });
  return {
    principal,
    sales,
    dividends,
    movements: [...movements].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)),
    statementDividends: fromStatements,
    deposits: deposits.report,
    depositMovements: deposits.movements,
    corporateActions: adjusted.actions,
    crossChecks: crossChecksOf(),
    ledger,
    allocation,
    comparison,
    years,
    balances: Object.fromEntries(Object.entries(balances).map(([k, v]) => [k, str(v)])) as Record<PoolKind, DecStr>,
    recentIncomeUSD,
    lastTradeFx: lastTrade?.impliedFx ?? null,
    firstThaiTradeYear: firstThaiYear(input.transactions),
    hasOptionGains: offshore.some((t) => t.instrument === 'OPTION' && (t.type === 'SEL' || t.type === 'EXP')),
    hasZeroCostRewardSales: ledger.lots.some((l) => l.zeroCostReward && sold.has(l.id)),
  };
}
