import { SPREADSHEET_PARSER_ID } from '@/domain/importTemplate';
import type { Ccy, DecStr, ISODate, SourceDocument, Transaction, TxType } from '@/domain/types';

/** How a row stands against validation (spec §8 "สถานะ validation"): its own open issues, else its document's. */
export type RowCheck = 'OK' | 'WARN' | 'ERROR';

/**
 * One flat row of the Transactions tab, the CSV and the Excel sheet (spec §8): every Transaction field plus the
 * file it came from and its validation state. Money stays a decimal string; only display and sorting read numbers.
 */
export interface TxRow {
  id: string;
  dedupeKey: string;
  documentId: string;
  fileName: string;
  taxInvoiceNo: string;
  orderId: string;
  market: 'OFFSHORE' | 'TH';
  instrument: 'STOCK' | 'OPTION';
  tradeDate: ISODate;
  /** YYYY-MM of tradeDate, for "group by month". */
  month: string;
  settlementDate: ISODate;
  type: TxType;
  symbol: string;
  exchangeMic: string;
  units: DecStr;
  unitPrice: DecStr;
  effectivePrice: DecStr;
  currency: Ccy;
  grossCcy: DecStr;
  grossThb: DecStr | null;
  feeCcy: DecStr;
  feeThb: DecStr | null;
  whtCcy: DecStr;
  whtThb: DecStr | null;
  totalCcy: DecStr;
  totalThb: DecStr | null;
  impliedFx: DecStr | null;
  check: RowCheck;
  /** Absent = counted. Excluded rows are struck through and left out of every aggregate (spec §8). */
  excludedReason?: 'VOIDED' | 'SUSPECTED_DUPLICATE' | 'IN_DIME_DOC';
  manualOverride: boolean;
  /** Read from the user's own spreadsheet, not from a broker document. */
  imported?: true;
  rowWarnings: string[];
  source?: { page: number; y: number };
}

const RANK: Record<RowCheck, number> = { OK: 0, WARN: 1, ERROR: 2 };

function rowCheck(doc: SourceDocument | undefined, tx: Transaction): RowCheck {
  if (!doc) return 'OK';
  const idx = (doc.parsedRows ?? []).findIndex((r) => r.id === tx.id);
  let worst: RowCheck = 'OK';
  for (const i of doc.validation.issues) {
    if (i.ackAt) continue;
    // Row issues apply to their row; document-wide issues (no rowIdx) apply to every row of the document.
    if (i.rowIdx !== undefined && i.rowIdx !== idx) continue;
    if (RANK[i.level] > RANK[worst]) worst = i.level;
  }
  return worst;
}

function toTxRow(tx: Transaction, doc: SourceDocument | undefined): TxRow {
  return {
    id: tx.id,
    dedupeKey: tx.dedupeKey,
    documentId: tx.documentId,
    fileName: doc?.fileName ?? '',
    taxInvoiceNo: doc?.taxInvoiceNo ?? tx.dedupeKey.split('|')[0] ?? '',
    orderId: tx.orderId,
    market: tx.market,
    instrument: tx.instrument,
    tradeDate: tx.tradeDate,
    month: tx.tradeDate.slice(0, 7),
    settlementDate: tx.settlementDate,
    type: tx.type,
    symbol: tx.symbol,
    exchangeMic: tx.exchangeMic ?? '',
    units: tx.units,
    unitPrice: tx.unitPrice,
    effectivePrice: tx.effectivePrice,
    currency: tx.currency,
    grossCcy: tx.gross.ccy,
    grossThb: tx.gross.thb,
    feeCcy: tx.feeInclVat.ccy,
    feeThb: tx.feeInclVat.thb,
    whtCcy: tx.withholdingTax.ccy,
    whtThb: tx.withholdingTax.thb,
    totalCcy: tx.total.ccy,
    totalThb: tx.total.thb,
    impliedFx: tx.impliedFx ?? null,
    check: rowCheck(doc, tx),
    ...(tx.excludedReason ? { excludedReason: tx.excludedReason } : {}),
    manualOverride: !!tx.manualOverride,
    ...(doc?.parserId === SPREADSHEET_PARSER_ID ? { imported: true as const } : {}),
    rowWarnings: tx.rowWarnings,
    ...(tx.source ? { source: tx.source } : {}),
  };
}

/** Newest first, then by invoice and line, so the order is stable for exports and tests. */
export function buildTxRows(transactions: readonly Transaction[], docs: ReadonlyMap<string, SourceDocument>): TxRow[] {
  return transactions
    .map((t) => toTxRow(t, docs.get(t.documentId)))
    .sort(
      (a, b) =>
        b.tradeDate.localeCompare(a.tradeDate) ||
        a.taxInvoiceNo.localeCompare(b.taxInvoiceNo) ||
        a.orderId.localeCompare(b.orderId) ||
        a.id.localeCompare(b.id),
    );
}
