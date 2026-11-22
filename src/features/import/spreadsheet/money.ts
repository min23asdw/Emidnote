import Decimal from 'decimal.js';
import type { Money2, TxType } from '@/domain/types';

export interface Amounts {
  gross: Decimal;
  fee: Decimal;
  wht: Decimal;
  net?: Decimal;
  grossThb?: Decimal;
  feeThb?: Decimal;
  whtThb?: Decimal;
  netThb?: Decimal;
  fxRate?: Decimal;
}

export interface MoneyLines {
  gross: Money2;
  feeInclVat: Money2;
  withholdingTax: Money2;
  total: Money2;
  /** A THB amount could not be worked out (no THB column and no rate): the row still counts, with a note. */
  thbMissing: boolean;
}

/** Buy-like rows pay fees on top of gross; sell-like rows receive gross less fees (spec §4.5 V2). */
export function feeSign(type: TxType): 1 | -1 | 0 {
  if (type === 'BUY' || type === 'REW' || type === 'EXC') return 1;
  if (type === 'SEL' || type === 'EXP') return -1;
  return 0;
}

const str = (d: Decimal): string => d.toFixed();
const thb = (d: Decimal): string => d.toDecimalPlaces(2).toFixed();

/**
 * The four money lines of a Transaction from what the file gave. Missing totals are worked out the way the ledger
 * checks them (gross ± fee ± WHT). THB amounts come from their own columns, else from the rate (the given one, or
 * THB gross ÷ gross), else a THB trade is its own THB amount.
 */
export function buildMoney(a: Amounts, type: TxType, currency: string): MoneyLines {
  const sign = feeSign(type);
  const total = a.net ?? a.gross.plus(a.fee.plus(a.wht).times(sign));
  const fx =
    currency === 'THB'
      ? new Decimal(1)
      : (a.fxRate ?? (a.grossThb && !a.gross.isZero() ? a.grossThb.div(a.gross) : undefined));
  const at = (given: Decimal | undefined, ccy: Decimal): string | null =>
    given ? thb(given) : ccy.isZero() ? '0' : fx ? thb(ccy.times(fx)) : null;
  const grossT = at(a.grossThb, a.gross);
  const feeT = at(a.feeThb, a.fee);
  const whtT = at(a.whtThb, a.wht);
  // Without a given net, the THB total is the THB lines added the same way, so the ledger's THB check holds.
  const summed =
    a.net === undefined && grossT !== null && feeT !== null && whtT !== null
      ? new Decimal(grossT).plus(new Decimal(feeT).plus(whtT).times(sign))
      : undefined;
  const lines = {
    gross: { ccy: str(a.gross), thb: grossT },
    feeInclVat: { ccy: str(a.fee), thb: feeT },
    withholdingTax: { ccy: str(a.wht), thb: whtT },
    total: { ccy: str(total), thb: at(a.netThb ?? summed, total) },
  };
  const thbMissing = Object.values(lines).some((m) => m.thb === null);
  return { ...lines, thbMissing };
}
