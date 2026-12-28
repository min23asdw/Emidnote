import type { CashMoveKind, AllocationPolicy, PoolKind, TaxSettings } from '@/domain/tax/types';
import type { ExemptReason, FxSource } from '@/domain/tax/allocator';
import type { Pnd90Line } from '@/domain/tax/pnd90';
import type { SaleRow } from '@/domain/tax/salesReport';
import type { CostMethod, DecStr, DocType, ISODate, TxType } from '@/domain/types';

/**
 * The Financial Structure Report of one tax year (spec §7.6), as plain data: the PDF and the Excel file are two
 * renderings of this one object, and its figures come from the same model as the Tax page.
 */

export interface PackMeta {
  year: number;
  /** ISO instant the pack was made. */
  createdAt: string;
  /** Typed on the Report tab for the cover; never stored (spec §9.2). */
  taxpayerName?: string;
}

export interface PackBasis {
  costMethod: CostMethod;
  policy: AllocationPolicy;
  gainSection: TaxSettings['gainSection'];
  lossNetting: boolean;
  /** Principal from the user's transfers, or estimated from purchases. */
  principalSource: 'RECORDED' | 'ESTIMATE';
  pre2024USD: DecStr;
}

/** Money through the Dime USD account in the year (USD), for the flow diagram (spec §7.6 item 3). */
export interface PackFlow {
  sources: { key: 'principal' | 'proceeds' | 'dividends' | 'interest' | 'balanceUsed'; usd: DecStr }[];
  uses: { key: 'bought' | 'remitted' | 'keptAbroad' | 'balanceAdded'; usd: DecStr }[];
  /** What the money brought home was, in THB (allocator output). */
  remittedSplit: { key: 'principal' | 'pre2024' | 'gain' | 'dividend' | 'interest'; thb: DecStr }[];
}

export interface CashFlowRow {
  date: ISODate;
  kind: CashMoveKind;
  usd: DecStr | null;
  thb: DecStr | null;
  fx: DecStr | null;
  remittance: boolean;
  estimated: boolean;
  ref: string;
}

/** One pool part of one outflow (spec §7.6 item 5). */
export interface AllocationRow {
  date: ISODate;
  movementId: string;
  remittance: boolean;
  amountUSD: DecStr;
  fx: DecStr;
  fxSource: FxSource;
  kind: PoolKind | 'SHORTFALL';
  sourceYear: number | null;
  usd: DecStr;
  thb: DecStr;
  taxable: boolean;
  exempt: ExemptReason | null;
}

export interface DividendRow {
  payDate: ISODate;
  symbol: string;
  grossUSD: DecStr;
  whtUSD: DecStr;
  netUSD: DecStr;
  whtRate: DecStr;
  estimated: boolean;
}

export interface PackFtc {
  /** Gross dividends brought in this year (THB), the income the US taxed. */
  foreignIncomeTHB: DecStr;
  /** US tax on what was brought in (THB). */
  usTaxTHB: DecStr;
  assessableTHB: DecStr;
  thaiTaxTHB: DecStr;
  limitTHB: DecStr;
  creditTHB: DecStr;
  excessTHB: DecStr;
}

export interface TxPackRow {
  tradeDate: ISODate;
  type: TxType;
  symbol: string;
  units: DecStr;
  unitPrice: DecStr;
  totalUSD: DecStr;
  totalTHB: DecStr | null;
  fx: DecStr | null;
  invoice: string;
  orderId: string;
}

/** A Thai-market trade (SET stock or fund unit) of the year: listed for the record only, never in any tax figure. */
export interface ThaiTradeRow {
  tradeDate: ISODate;
  type: TxType;
  instrument: 'STOCK' | 'OPTION' | 'FUND';
  symbol: string;
  units: DecStr;
  unitPrice: DecStr;
  feeTHB: DecStr;
  totalTHB: DecStr;
  invoice: string;
  orderId: string;
}

export interface FxRow {
  date: ISODate;
  rate: DecStr;
  source: FxSource;
  usedFor: 'REMITTANCE' | 'OUTFLOW';
}

export interface DocPackRow {
  fileName: string;
  sha256: string;
  docType: DocType;
  invoice: string;
  date: ISODate | null;
}

export type PackWarning =
  | 'DRAFT'
  | 'INCOMPLETE'
  | 'TABLE_ASSUMED'
  | 'PRINCIPAL_ESTIMATED'
  | 'DIVIDENDS_ESTIMATED'
  | 'UNMATCHED_SALES'
  | 'OPTION_GAINS'
  | 'ZERO_COST_REWARDS';

export interface TaxPack {
  meta: PackMeta;
  basis: PackBasis;
  warnings: PackWarning[];
  /** Same lines as the Report tab (pnd90Lines), so both always agree. */
  pnd90: Pnd90Line[];
  flow: PackFlow;
  cashFlows: CashFlowRow[];
  allocations: AllocationRow[];
  sales: SaleRow[];
  dividends: DividendRow[];
  ftc: PackFtc;
  transactions: TxPackRow[];
  fx: FxRow[];
  /** Thai-market trades of the year (exempt gains), for the record only. Empty for most people. */
  thaiTrades: ThaiTradeRow[];
  documents: DocPackRow[];
}
