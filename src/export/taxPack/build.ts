import { D, type Dec, ZERO, str } from '@/domain/decimal';
import type { TaxModel, TaxYearResult } from '@/domain/tax/model';
import { pnd90Lines } from '@/domain/tax/pnd90';
import { invoiceOf } from '@/domain/tax/salesReport';
import type { PoolKind, TaxSettings } from '@/domain/tax/types';
import type { DecStr, SourceDocument, Transaction } from '@/domain/types';
import type {
  AllocationRow,
  CashFlowRow,
  DividendRow,
  DocPackRow,
  FxRow,
  PackFlow,
  PackMeta,
  PackWarning,
  TaxPack,
  ThaiTradeRow,
  TxPackRow,
} from './types';

/** Builds the tax pack of one year from the Tax page's own model (spec §7.6). Pure, so it is tested in Node. */

const sum = <T>(rows: readonly T[], f: (r: T) => DecStr | null | undefined): Dec =>
  rows.reduce((s, r) => s.plus(f(r) || 0), ZERO);
const inYear = (date: string, year: number): boolean => date.startsWith(`${year}-`);

export type PackDocument = Pick<
  SourceDocument,
  'id' | 'fileName' | 'docType' | 'taxInvoiceNo' | 'documentNo' | 'effectiveDate' | 'issueDate'
>;

export interface TaxPackInput {
  /** The full model (with the ledger), built from the same input as the Tax page. */
  model: TaxModel;
  meta: PackMeta;
  settings: TaxSettings;
  draftTwoYear: boolean;
  /** Every stored transaction; the pack keeps the counted offshore ones. */
  transactions: readonly Transaction[];
  documents: readonly PackDocument[];
}

function warningsOf(input: TaxPackInput, result: TaxYearResult, pack: Pick<TaxPack, 'dividends' | 'sales'>) {
  const { model } = input;
  const w: PackWarning[] = [];
  if (input.draftTwoYear) w.push('DRAFT');
  // Same rule as the Report tab, so the page and the pack flag the same thing.
  if (model.allocation.warnings.some((x) => x.kind === 'FX_MISSING' || x.kind === 'SHORTFALL')) w.push('INCOMPLETE');
  if (result.tableAssumed) w.push('TABLE_ASSUMED');
  if (model.principal.source === 'ESTIMATE') w.push('PRINCIPAL_ESTIMATED');
  if (pack.dividends.some((d) => d.estimated)) w.push('DIVIDENDS_ESTIMATED');
  if (pack.sales.some((s) => s.unmatchedUnits)) w.push('UNMATCHED_SALES');
  if (model.hasOptionGains) w.push('OPTION_GAINS');
  if (model.hasZeroCostRewardSales) w.push('ZERO_COST_REWARDS');
  return w;
}

function allocationRows(model: TaxModel, year: number): AllocationRow[] {
  return model.allocation.allocations
    .filter((a) => a.year === year)
    .flatMap((a) => {
      const base = {
        date: a.date,
        movementId: a.movementId,
        remittance: a.remittance,
        amountUSD: a.amountUSD,
        fx: a.fx,
        fxSource: a.fxSource,
      };
      const parts = a.parts.map((p): AllocationRow => ({
        ...base,
        kind: p.kind,
        sourceYear: p.sourceYear,
        usd: p.usd,
        thb: p.thb,
        taxable: p.taxable,
        exempt: p.exempt ?? null,
      }));
      if (new D(a.shortfallUSD).lte(0)) return parts;
      const thb = str(new D(a.shortfallUSD).mul(a.fx || 0));
      const shortfall: AllocationRow = {
        ...base,
        kind: 'SHORTFALL',
        sourceYear: null,
        usd: a.shortfallUSD,
        thb,
        taxable: false,
        exempt: null,
      };
      return [...parts, shortfall];
    });
}

function flowOf(
  model: TaxModel,
  offshore: readonly Transaction[],
  year: number,
  dividends: readonly DividendRow[],
): PackFlow {
  const moves = model.movements.filter((m) => inYear(m.date, year));
  const outflows = model.allocation.allocations.filter((a) => a.year === year);
  const salesYear = model.sales.years.find((y) => y.year === year);
  const principal = sum(
    moves.filter((m) => m.kind === 'THB_TO_USD' || m.kind === 'DEPOSIT_USD'),
    (m) => m.amountUSD,
  );
  const interest = sum(
    moves.filter((m) => m.kind === 'INTEREST'),
    (m) => m.amountUSD,
  );
  const proceeds = new D(salesYear?.proceedsUSD ?? 0);
  const divs = sum(dividends, (d) => d.netUSD);
  // Cash spent on purchases: BUY only. The sales report's "bought" also counts REW (free shares at market price)
  // and EXC, which never left the USD account (review).
  const bought = sum(
    offshore.filter((t) => t.type === 'BUY' && inYear(t.tradeDate, year)),
    (t) => str(new D(t.gross.ccy).plus(t.feeInclVat.ccy)),
  );
  const remitted = sum(
    outflows.filter((a) => a.remittance),
    (a) => a.amountUSD,
  );
  const kept = sum(
    outflows.filter((a) => !a.remittance),
    (a) => a.amountUSD,
  );
  const net = principal.plus(proceeds).plus(divs).plus(interest).minus(bought).minus(remitted).minus(kept);
  const split = new Map<PoolKind, Dec>();
  for (const a of outflows.filter((x) => x.remittance))
    for (const p of a.parts) split.set(p.kind, (split.get(p.kind) ?? ZERO).plus(p.thb));
  const thbOf = (k: PoolKind) => str(split.get(k) ?? ZERO);
  return {
    sources: [
      { key: 'principal', usd: str(principal) },
      { key: 'proceeds', usd: str(proceeds) },
      { key: 'dividends', usd: str(divs) },
      { key: 'interest', usd: str(interest) },
      { key: 'balanceUsed', usd: str(D.max(net.neg(), 0)) },
    ],
    uses: [
      { key: 'bought', usd: str(bought) },
      { key: 'remitted', usd: str(remitted) },
      { key: 'keptAbroad', usd: str(kept) },
      { key: 'balanceAdded', usd: str(D.max(net, 0)) },
    ],
    remittedSplit: [
      { key: 'principal', thb: thbOf('PRINCIPAL') },
      { key: 'pre2024', thb: thbOf('PRE2024') },
      { key: 'gain', thb: thbOf('GAIN') },
      { key: 'dividend', thb: thbOf('DIV') },
      { key: 'interest', thb: thbOf('INTEREST') },
    ],
  };
}

function cashFlowRows(model: TaxModel, year: number): CashFlowRow[] {
  return model.movements
    .filter((m) => inYear(m.date, year))
    .map((m) => ({
      date: m.date,
      kind: m.kind,
      usd: m.amountUSD ?? null,
      thb: m.amountTHB ?? null,
      fx: m.fx ?? null,
      remittance: m.isRemittanceToThailand,
      estimated: m.source === 'ESTIMATE',
      ref: [m.evidenceRef, m.note].filter(Boolean).join(' · '),
    }));
}

function fxRows(allocations: readonly AllocationRow[]): FxRow[] {
  const seen = new Map<string, FxRow>();
  for (const a of allocations) {
    const key = `${a.date}|${a.fx}|${a.fxSource}`;
    const prev = seen.get(key);
    // A rate that values a remittance is the one that matters; say so when both kinds used it.
    if (!prev || (a.remittance && prev.usedFor === 'OUTFLOW'))
      seen.set(key, { date: a.date, rate: a.fx, source: a.fxSource, usedFor: a.remittance ? 'REMITTANCE' : 'OUTFLOW' });
  }
  return [...seen.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function txRows(offshore: readonly Transaction[], year: number): TxPackRow[] {
  return offshore
    .filter((t) => inYear(t.tradeDate, year))
    .sort((a, b) => a.tradeDate.localeCompare(b.tradeDate) || a.id.localeCompare(b.id))
    .map((t) => ({
      tradeDate: t.tradeDate,
      type: t.type,
      symbol: t.symbol,
      units: t.units,
      unitPrice: t.unitPrice,
      totalUSD: t.total.ccy,
      totalTHB: t.total.thb,
      fx: t.impliedFx ?? null,
      invoice: invoiceOf(t) ?? '',
      orderId: t.orderId,
    }));
}

const thaiOf = (transactions: readonly Transaction[], year: number): Transaction[] =>
  transactions.filter((t) => !t.excludedReason && t.market === 'TH' && inYear(t.tradeDate, year));

function thaiTradeRows(thai: readonly Transaction[]): ThaiTradeRow[] {
  return [...thai]
    .sort((a, b) => a.tradeDate.localeCompare(b.tradeDate) || a.id.localeCompare(b.id))
    .map((t) => ({
      tradeDate: t.tradeDate,
      type: t.type,
      instrument: t.instrument,
      symbol: t.symbol,
      units: t.units,
      unitPrice: t.unitPrice,
      feeTHB: t.feeInclVat.ccy,
      totalTHB: t.total.ccy,
      invoice: invoiceOf(t) ?? '',
      orderId: t.orderId,
    }));
}

const offshoreOf = (transactions: readonly Transaction[]): Transaction[] =>
  transactions.filter((t) => !t.excludedReason && t.market === 'OFFSHORE');

/**
 * The source files behind a year's figures: its trades, the purchases its sales used (earlier years too) and the
 * statements its dividends came from. Exported so the worker reads only these documents from the database.
 */
export function packDocumentIds(model: TaxModel, transactions: readonly Transaction[], year: number): string[] {
  const offshore = offshoreOf(transactions);
  const txById = new Map(offshore.map((t) => [t.id, t]));
  const lotTx = new Map(model.ledger.lots.map((l) => [l.id, l.openTxId]));
  const ids = new Set<string>();
  for (const d of model.dividends) if (d.documentId && inYear(d.payDate, year)) ids.add(d.documentId);
  for (const t of offshore) if (inYear(t.tradeDate, year)) ids.add(t.documentId);
  for (const t of thaiOf(transactions, year)) ids.add(t.documentId);
  for (const m of model.ledger.matches) {
    if (!inYear(m.sellDate, year)) continue;
    const buy = txById.get(lotTx.get(m.lotId) ?? '');
    if (buy) ids.add(buy.documentId);
  }
  // M9: deposit statements whose period touches the year (the cash-flow table cites them).
  for (const s of model.deposits.statements) {
    if (s.from.slice(0, 4) <= String(year) && s.to.slice(0, 4) >= String(year)) ids.add(s.documentId);
  }
  return [...ids].sort();
}

function documentRows(input: TaxPackInput, year: number): DocPackRow[] {
  const ids = new Set(packDocumentIds(input.model, input.transactions, year));
  return input.documents
    .filter((d) => ids.has(d.id))
    .map((d) => ({
      fileName: d.fileName,
      sha256: d.id,
      docType: d.docType,
      invoice: d.taxInvoiceNo ?? d.documentNo ?? '',
      date: d.effectiveDate ?? d.issueDate ?? null,
    }))
    .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || a.fileName.localeCompare(b.fileName));
}

export function buildTaxPack(input: TaxPackInput): TaxPack {
  const { model, meta } = input;
  const year = meta.year;
  const result = model.years.find((y) => y.year === year);
  if (!result) throw new Error(`tax pack: year ${year} is not in the model`);
  const offshore = offshoreOf(input.transactions);
  const yearDividends = model.dividends.filter((d) => inYear(d.payDate, year));
  const dividends: DividendRow[] = yearDividends.map((d) => ({
    payDate: d.payDate,
    symbol: d.symbol,
    grossUSD: d.grossUSD,
    whtUSD: d.whtUSD,
    netUSD: d.netUSD,
    whtRate: d.whtRate,
    estimated: !!d.estimated,
  }));
  const sales = model.sales.rows.filter((r) => inYear(r.sellDate, year));
  const allocations = allocationRows(model, year);
  const m = result.main;
  const pack: TaxPack = {
    meta,
    basis: {
      costMethod: input.settings.costMethod,
      policy: input.settings.policy,
      gainSection: input.settings.gainSection,
      lossNetting: input.settings.lossNetting,
      principalSource: model.principal.source,
      pre2024USD: input.settings.pre2024USD,
    },
    warnings: [],
    pnd90: pnd90Lines(result),
    flow: flowOf(model, offshore, year, dividends),
    cashFlows: cashFlowRows(model, year),
    allocations,
    sales,
    dividends,
    ftc: {
      foreignIncomeTHB: result.foreign?.dividendGrossTHB ?? '0',
      usTaxTHB: result.foreign?.dividendWhtTHB ?? '0',
      assessableTHB: m.assessable.total,
      thaiTaxTHB: m.tax,
      limitTHB: m.ftc.limit,
      creditTHB: m.ftc.credit,
      excessTHB: m.ftc.excess,
    },
    transactions: txRows(offshore, year),
    fx: fxRows(allocations),
    thaiTrades: thaiTradeRows(thaiOf(input.transactions, year)),
    documents: documentRows(input, year),
  };
  return { ...pack, warnings: warningsOf(input, result, pack) };
}
