import type { Money2, OptionInfo, TxType, ValidationIssue, DecStr } from '@/domain/types';
import { hashString } from '@/lib/hash';
import { Decimal, decStr } from '../numbers';
import type { ParsedTransaction } from '../types';

const KNOWN_TYPES: readonly TxType[] = ['BUY', 'SEL', 'REW', 'EXC', 'EXP'];
const OCC_RE = /^([A-Z]{1,6})(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/;

/** Spec §4.3 step 7: unknown types become ADJ with an ERROR for Review. */
export function mapTxType(raw: string): { type: TxType; known: boolean } {
  const t = raw.trim().toUpperCase() as TxType;
  return KNOWN_TYPES.includes(t) ? { type: t, known: true } : { type: 'ADJ', known: false };
}

export function parseOccSymbol(symbol: string): OptionInfo | undefined {
  const m = OCC_RE.exec(symbol);
  if (!m) return undefined;
  const [, underlying, yy, mm, dd, right, strike] = m;
  return {
    underlying: underlying!,
    expiry: `20${yy}-${mm}-${dd}`,
    right: right as 'C' | 'P',
    strike: new Decimal(strike!).div(1000).toFixed(3),
    occSymbol: symbol,
  };
}

export interface RowInput {
  taxInvoiceNo: string;
  lineIdx: number;
  orderId: string;
  market: 'OFFSHORE' | 'TH';
  tradeDate: string;
  settlementDate: string;
  typeRaw: string;
  symbol: string;
  exchangeMic?: string;
  option?: OptionInfo;
  units: string;
  unitPrice: string;
  currency: string;
  gross: Money2;
  feeInclVat: Money2;
  feeBreakdownTH?: { feeExVat: DecStr; vat: DecStr };
  withholdingTax: Money2;
  total: Money2;
  rowWarnings: string[];
  source: { page: number; y: number };
}

/** Assemble a Transaction with its keys (spec §3, §4.6) and derived prices (§4.3: never trust printed price). */
export function buildTransaction(r: RowInput): { tx: ParsedTransaction; issues: ValidationIssue[] } {
  const issues: ValidationIssue[] = [];
  const { type, known } = mapTxType(r.typeRaw);
  if (!known) {
    issues.push({
      rule: 'P3',
      level: 'ERROR',
      rowIdx: r.lineIdx,
      message: `unknown transaction type "${r.typeRaw}" stored as ADJ`,
    });
  }
  const units = decStr(r.units);
  const unitsD = new Decimal(units);
  const gross: Money2 = r.gross;
  const effectivePrice = unitsD.isZero() ? '0' : new Decimal(gross.ccy).div(unitsD).toDecimalPlaces(8).toString();
  const impliedFx =
    r.market === 'OFFSHORE' && gross.thb !== null && !new Decimal(gross.ccy).isZero()
      ? new Decimal(gross.thb).div(gross.ccy).toDecimalPlaces(6).toString()
      : undefined;
  const dedupeKey = `${r.taxInvoiceNo}|${r.orderId}`;
  const tradeKey = [r.orderId, r.settlementDate, type, r.symbol, units, gross.ccy].join('|');
  const tx: ParsedTransaction = {
    id: hashString(`${r.taxInvoiceNo}:${r.orderId}:${r.lineIdx}`),
    dedupeKey,
    tradeKey,
    orderId: r.orderId,
    market: r.market,
    instrument: r.option ? 'OPTION' : 'STOCK',
    ...(r.option ? { option: r.option } : {}),
    tradeDate: r.tradeDate,
    settlementDate: r.settlementDate,
    type,
    symbol: r.symbol,
    ...(r.exchangeMic ? { exchangeMic: r.exchangeMic } : {}),
    units,
    unitPrice: decStr(r.unitPrice),
    effectivePrice,
    currency: r.currency,
    gross,
    feeInclVat: r.feeInclVat,
    ...(r.feeBreakdownTH ? { feeBreakdownTH: r.feeBreakdownTH } : {}),
    withholdingTax: r.withholdingTax,
    total: r.total,
    ...(impliedFx ? { impliedFx } : {}),
    rowWarnings: r.rowWarnings,
    source: r.source,
  };
  return { tx, issues };
}

/**
 * Recompute the fields derived from a row's amounts (M2: after a user edit). Keys follow spec §4.6; the printed
 * unit price is never used for the effective price (§4.3).
 */
export function rederive<T extends ParsedTransaction>(tx: T): T {
  const unitsD = new Decimal(tx.units);
  const grossC = new Decimal(tx.gross.ccy);
  const { impliedFx: _old, ...rest } = tx;
  const impliedFx =
    tx.market === 'OFFSHORE' && tx.gross.thb !== null && !grossC.isZero()
      ? new Decimal(tx.gross.thb).div(grossC).toDecimalPlaces(6).toString()
      : undefined;
  return {
    ...rest,
    effectivePrice: unitsD.isZero() ? '0' : grossC.div(unitsD).toDecimalPlaces(8).toString(),
    tradeKey: [tx.orderId, tx.settlementDate, tx.type, tx.symbol, tx.units, tx.gross.ccy].join('|'),
    ...(impliedFx ? { impliedFx } : {}),
  } as T;
}
