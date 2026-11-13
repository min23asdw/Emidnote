import Decimal from 'decimal.js';
import type { DecStr, ISODate, Transaction } from '../types';
import type { LedgerResult } from '../lots';
import type { PrincipalEstimate } from './principalEstimate';

/**
 * "What did I invest, what did I sell, at what rates?" (user feedback; spec §7.6 item 6, the per-transaction gain
 * table for the Revenue Department). One row per sale with the purchases it used, their dates, rates and Dime invoice
 * numbers, and a yearly summary. Offshore only (spec §7.1). Values come from the documents: cost at the purchase rate,
 * proceeds at the sale rate — the THB reference valuation; tax itself uses the rate of the day money comes home.
 */

const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
type Dec = InstanceType<typeof D>;
const ZERO = new D(0);
const str = (d: Dec) => d.toFixed();
const rate = (thb: Dec, usd: Dec): DecStr | null => (usd.gt(0) && thb.gt(0) ? thb.div(usd).toFixed() : null);

/** Dime's tax invoice number, the first part of `dedupeKey` (`taxInvoiceNo|orderId`). */
export const invoiceOf = (t: Transaction | undefined): string | null => t?.dedupeKey.split('|')[0] || null;

export interface SaleLotPart {
  /** null under AVERAGE (a pool has no single purchase). */
  buyDate: ISODate | null;
  units: DecStr;
  costUSD: DecStr;
  costTHB: DecStr;
  fxBuy: DecStr | null;
  buyInvoice: string | null;
  /** The purchase's PDF and the row's place on it, so the invoice can be opened or downloaded; null under AVERAGE. */
  buyDoc: BuyDocRef | null;
}

export interface BuyDocRef {
  id: string;
  page?: number;
  y?: number;
}

const docRefOf = (t: Transaction | undefined): BuyDocRef | null =>
  t ? { id: t.documentId, ...(t.source ? { page: t.source.page, y: t.source.y } : {}) } : null;

export interface SaleRow {
  txId: string;
  sellDate: ISODate;
  symbol: string;
  units: DecStr;
  proceedsUSD: DecStr;
  proceedsTHB: DecStr;
  fxSell: DecStr | null;
  costUSD: DecStr;
  costTHB: DecStr;
  /** Weighted over the lots used. */
  fxBuy: DecStr | null;
  gainUSD: DecStr;
  gainTHB: DecStr;
  /** Part of the THB gain due to the exchange rate (spec §5.2). */
  fxComponentTHB: DecStr;
  sellInvoice: string | null;
  parts: SaleLotPart[];
  /** Units sold with no purchase in the documents; their cost is the user's figure, else 0. */
  unmatchedUnits?: DecStr;
}

export interface YearSales {
  year: number;
  /** New money sent out that year (recorded transfers, or the estimate from purchases). */
  newMoneyUSD: DecStr;
  newMoneyTHB: DecStr;
  /** Everything bought that year (incl. with reinvested proceeds). */
  boughtUSD: DecStr;
  boughtTHB: DecStr;
  soldCostUSD: DecStr;
  soldCostTHB: DecStr;
  proceedsUSD: DecStr;
  proceedsTHB: DecStr;
  gainUSD: DecStr;
  gainTHB: DecStr;
  sales: number;
}

export interface SalesReport {
  rows: SaleRow[];
  years: YearSales[];
}

export function salesReport(input: {
  ledger: LedgerResult;
  transactions: readonly Transaction[];
  newMoney: Pick<PrincipalEstimate, 'byYear'>;
  unmatchedCostUSD?: Readonly<Record<string, DecStr>>;
}): SalesReport {
  const byId = new Map(input.transactions.map((t) => [t.id, t]));
  const lotById = new Map(input.ledger.lots.map((l) => [l.id, l]));
  const offshore = input.ledger.matches.filter((m) => m.market === 'OFFSHORE');

  const bySale = new Map<string, typeof offshore>();
  for (const m of offshore) bySale.set(m.sellTxId, [...(bySale.get(m.sellTxId) ?? []), m]);

  const rows: SaleRow[] = [...bySale].map(([txId, ms]) => {
    const sum = (f: (m: (typeof ms)[number]) => DecStr) => ms.reduce((s, m) => s.plus(f(m)), ZERO);
    const proceedsUSD = sum((m) => m.proceedsCcy);
    const proceedsTHB = sum((m) => m.proceedsTHB);
    const costUSD = sum((m) => m.costCcy);
    const costTHB = sum((m) => m.costTHB);
    return {
      txId,
      sellDate: ms[0]!.sellDate,
      symbol: ms[0]!.symbol,
      units: str(sum((m) => m.units)),
      proceedsUSD: str(proceedsUSD),
      proceedsTHB: str(proceedsTHB),
      fxSell: rate(proceedsTHB, proceedsUSD),
      costUSD: str(costUSD),
      costTHB: str(costTHB),
      fxBuy: rate(costTHB, costUSD),
      gainUSD: str(sum((m) => m.gainCcy)),
      gainTHB: str(sum((m) => m.gainTHB)),
      fxComponentTHB: str(sum((m) => m.fxComponentTHB)),
      sellInvoice: invoiceOf(byId.get(txId)),
      parts: ms.map((m) => {
        const lot = lotById.get(m.lotId);
        const buyTx = lot ? byId.get(lot.openTxId) : undefined;
        return {
          buyDate: m.openDate,
          units: m.units,
          costUSD: m.costCcy,
          costTHB: m.costTHB,
          fxBuy: rate(new D(m.costTHB), new D(m.costCcy)),
          buyInvoice: invoiceOf(buyTx),
          buyDoc: docRefOf(buyTx),
        };
      }),
    };
  });

  // Sales with no purchase to match (the real files have one): cost from the user, else 0, valued at the sale rate.
  for (const u of input.ledger.unmatched.filter((x) => x.market === 'OFFSHORE')) {
    const proceedsUSD = new D(u.proceedsCcy);
    const proceedsTHB = new D(u.proceedsTHB);
    const fx = proceedsUSD.gt(0) ? proceedsTHB.div(proceedsUSD) : ZERO;
    const costUSD = new D(input.unmatchedCostUSD?.[u.txId] ?? 0);
    const costTHB = costUSD.mul(fx);
    const existing = rows.find((r) => r.txId === u.txId);
    const extra = {
      proceedsUSD: proceedsUSD,
      proceedsTHB: proceedsTHB,
      costUSD,
      costTHB,
    };
    if (existing) {
      // Part of a sale matched and part did not: add the remainder to the same row.
      const add = (a: DecStr, b: Dec) => str(new D(a).plus(b));
      existing.proceedsUSD = add(existing.proceedsUSD, extra.proceedsUSD);
      existing.proceedsTHB = add(existing.proceedsTHB, extra.proceedsTHB);
      existing.costUSD = add(existing.costUSD, costUSD);
      existing.costTHB = add(existing.costTHB, costTHB);
      existing.gainUSD = add(existing.gainUSD, proceedsUSD.minus(costUSD));
      existing.gainTHB = add(existing.gainTHB, proceedsTHB.minus(costTHB));
      existing.units = add(existing.units, new D(u.units));
      existing.unmatchedUnits = u.units;
      continue;
    }
    rows.push({
      txId: u.txId,
      sellDate: u.sellDate,
      symbol: u.symbol,
      units: u.units,
      proceedsUSD: str(proceedsUSD),
      proceedsTHB: str(proceedsTHB),
      fxSell: rate(proceedsTHB, proceedsUSD),
      costUSD: str(costUSD),
      costTHB: str(costTHB),
      fxBuy: rate(costTHB, costUSD),
      gainUSD: str(proceedsUSD.minus(costUSD)),
      gainTHB: str(proceedsTHB.minus(costTHB)),
      fxComponentTHB: '0',
      sellInvoice: invoiceOf(byId.get(u.txId)),
      parts: [],
      unmatchedUnits: u.units,
    });
  }
  rows.sort((a, b) => a.sellDate.localeCompare(b.sellDate) || a.symbol.localeCompare(b.symbol));

  // Yearly summary.
  const years = new Map<number, Record<string, Dec>>();
  const bucket = (y: number) => {
    let b = years.get(y);
    if (!b) {
      b = Object.fromEntries(
        [
          'newMoneyUSD',
          'newMoneyTHB',
          'boughtUSD',
          'boughtTHB',
          'soldCostUSD',
          'soldCostTHB',
          'proceedsUSD',
          'proceedsTHB',
          'gainUSD',
          'gainTHB',
          'sales',
        ].map((k) => [k, ZERO]),
      );
      years.set(y, b);
    }
    return b;
  };
  for (const n of input.newMoney.byYear) {
    const b = bucket(n.year);
    b.newMoneyUSD = b.newMoneyUSD!.plus(n.usd);
    b.newMoneyTHB = b.newMoneyTHB!.plus(n.thb);
  }
  for (const t of input.transactions) {
    if (t.excludedReason || t.market !== 'OFFSHORE' || !['BUY', 'REW', 'EXC'].includes(t.type)) continue;
    const b = bucket(Number(t.tradeDate.slice(0, 4)));
    b.boughtUSD = b.boughtUSD!.plus(t.gross.ccy).plus(t.feeInclVat.ccy);
    b.boughtTHB = b.boughtTHB!.plus(t.gross.thb ?? 0).plus(t.feeInclVat.thb ?? 0);
  }
  for (const r of rows) {
    const b = bucket(Number(r.sellDate.slice(0, 4)));
    b.soldCostUSD = b.soldCostUSD!.plus(r.costUSD);
    b.soldCostTHB = b.soldCostTHB!.plus(r.costTHB);
    b.proceedsUSD = b.proceedsUSD!.plus(r.proceedsUSD);
    b.proceedsTHB = b.proceedsTHB!.plus(r.proceedsTHB);
    b.gainUSD = b.gainUSD!.plus(r.gainUSD);
    b.gainTHB = b.gainTHB!.plus(r.gainTHB);
    b.sales = b.sales!.plus(1);
  }
  return {
    rows,
    years: [...years]
      .sort(([a], [b]) => a - b)
      .map(([year, b]) => ({
        year,
        newMoneyUSD: str(b.newMoneyUSD!),
        newMoneyTHB: str(b.newMoneyTHB!),
        boughtUSD: str(b.boughtUSD!),
        boughtTHB: str(b.boughtTHB!),
        soldCostUSD: str(b.soldCostUSD!),
        soldCostTHB: str(b.soldCostTHB!),
        proceedsUSD: str(b.proceedsUSD!),
        proceedsTHB: str(b.proceedsTHB!),
        gainUSD: str(b.gainUSD!),
        gainTHB: str(b.gainTHB!),
        sales: b.sales!.toNumber(),
      })),
  };
}
