import type { CostMethod, DecStr, ISODate } from '../types';

/**
 * Tax-tool records (spec §3, §7). Money is a decimal string; dates are ISO. Additions beyond §3 are marked "M6:"
 * and recorded in DECISIONS.md.
 */

export type CashMoveKind =
  'THB_TO_USD' | 'USD_TO_THB' | 'DEPOSIT_THB' | 'WITHDRAW_THB' | 'DEPOSIT_USD' | 'WITHDRAW_USD' | 'INTEREST';

export interface CashMovement {
  id: string;
  date: ISODate;
  kind: CashMoveKind;
  amountUSD?: DecStr;
  amountTHB?: DecStr;
  /** THB per USD at this movement. For a remittance: the BOT average buying TT rate of that day (spec §7.3). */
  fx?: DecStr;
  /** USD→THB that lands in a Thai account (Dime! Save / a Thai bank). */
  isRemittanceToThailand: boolean;
  /** M6: ESTIMATE = principal derived from purchases (never stored, see principalEstimate.ts). */
  source: 'PARSED' | 'MANUAL' | 'CSV_IMPORT' | 'ESTIMATE';
  evidenceRef?: string;
  note?: string;
  /** M9: the CSV import this row came from, so one import can be undone as a whole. */
  batchId?: string;
}

export interface Dividend {
  id: string;
  documentId?: string;
  symbol: string;
  payDate: ISODate;
  exDate?: ISODate;
  grossUSD: DecStr;
  whtUSD: DecStr;
  /** whtUSD / grossUSD; kept for display, recomputed from the amounts when read. */
  whtRate: DecStr;
  netUSD: DecStr;
  fxAtPay?: DecStr;
  note?: string;
  /** M6: where it came from; absent = entered by hand. STATEMENT rows are derived on read, never stored. M9: CSV_IMPORT. */
  source?: 'MANUAL' | 'STATEMENT' | 'CSV_IMPORT';
  /** M9: the CSV import this row came from. */
  batchId?: string;
  /** M6: the withholding is assumed (15%), not printed in any document. */
  estimated?: true;
  /** M6, STATEMENT rows: the statement date the period starts after (null = from the account's start). */
  periodFrom?: ISODate | null;
}

/** Corporate income tax rate (%) the Thai company paid on the profit it distributes; '0' = no credit (BOI, REIT, funds). */
export type ThaiCreditRate = '30' | '25' | '23' | '20' | '0';

/** Per tax year, for ALL Thai dividends of that year: FINAL = 10% WHT is the final tax (ม.48(3)); INCLUDE = in ภ.ง.ด.90. */
export type ThaiDividendOption = 'FINAL' | 'INCLUDE';

/** Dividend from a Thai (SET) company, entered by hand; THB, taxed in the year it is paid (no remittance logic). */
export interface ThaiDividend {
  id: string;
  symbol: string;
  payDate: ISODate;
  grossTHB: DecStr;
  /** Tax withheld at source (10%, ม.50(2)); editable because a fund or a company may withhold differently. */
  whtTHB: DecStr;
  creditRate: ThaiCreditRate;
  note?: string;
  source: 'MANUAL';
}

export type IncomeSection = '40(1)' | '40(2)' | '40(4)' | '40(5)' | '40(6)' | '40(7)' | '40(8)';

export interface OtherIncome {
  /** M6: a stable id so the form can edit rows. */
  id: string;
  section: IncomeSection;
  amount: DecStr;
  /** Tax already withheld in Thailand (e.g. from salary), credited against the tax due. */
  whtPaid?: DecStr;
  /** M6: expenses the user claims for 40(5)–40(8); 40(1)+(2) use the standard 50% / 100,000 automatically. */
  expense?: DecStr;
}

export interface Deduction {
  id: string;
  code: string;
  label: string;
  amount: DecStr;
}

export type AllocationPolicy =
  'PRE2024_FIRST_THEN_PRINCIPAL' | 'PRINCIPAL_FIRST' | 'PRO_RATA' | 'GAINS_FIRST' | 'MANUAL';

export interface TaxYear {
  /** Gregorian; shown as B.E. (+543). */
  year: number;
  /** Days in Thailand that year; ≥ 180 = resident (spec §7.1). Unknown is treated as resident (conservative). */
  residentDays?: number;
  otherIncome: OtherIncome[];
  deductions: Deduction[];
  notes?: string;
  /** Thai dividends of this year: absent = FINAL (nothing to file). */
  thaiDividendOption?: ThaiDividendOption;
}

/** Pool kinds of the remittance allocator (spec §7.3). */
export type PoolKind = 'PRE2024' | 'PRINCIPAL' | 'DIV' | 'GAIN' | 'INTEREST';

/** MANUAL policy: how much of one outflow (USD) the user assigns to each kind; within a kind, oldest year first. */
export type ManualSplit = Partial<Record<PoolKind, DecStr>>;

/** M6: tax-tool choices, kept in kv `tax.settings`. */
export interface TaxSettings {
  costMethod: CostMethod;
  policy: AllocationPolicy;
  /** USD (or USD-equivalent capital) held on 31 Dec 2023 that no listed movement covers (spec §7.3 POOL_PRE2024). */
  pre2024USD: DecStr;
  pre2024Evidence?: string;
  /** Spec §7.5 item 3: net a loss against gains ("net ได้"). Default false = conservative. */
  lossNetting: boolean;
  /** Spec §7.1 note: 40(4)(ช) is the default; 40(8) is the alternative reading. */
  gainSection: '40(4)(ช)' | '40(8)';
  /** MANUAL splits per outflow movement id. */
  manual: Record<string, ManualSplit>;
  /** Cost (USD) the user supplies for sales with no matching purchase (an oversell); default 0 = all gain. */
  unmatchedCostUSD: Record<string, DecStr>;
  /** M9: corporate actions read from the monthly statements that the user turned off (their ids). */
  ignoredCorporateActions: string[];
  /** M9: years the user confirmed nothing was brought into Thailand (step 2 is then done without a record). */
  noRemittanceYears: number[];
}

export const DEFAULT_TAX_SETTINGS: TaxSettings = {
  costMethod: 'FIFO',
  policy: 'PRE2024_FIRST_THEN_PRINCIPAL',
  pre2024USD: '0',
  lossNetting: false,
  gainSection: '40(4)(ช)',
  manual: {},
  unmatchedCostUSD: {},
  ignoredCorporateActions: [],
  noRemittanceYears: [],
};
