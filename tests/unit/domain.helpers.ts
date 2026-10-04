import Decimal from 'decimal.js';
import type { Transaction, TxType } from '@/domain/types';

let seq = 0;

export interface TxSpec {
  date: string;
  type: TxType;
  symbol?: string;
  units: string;
  /** gross [ccy, thb] */
  gross: [string, string | null];
  fee?: [string, string | null];
  wht?: [string, string];
  market?: 'OFFSHORE' | 'TH';
  excluded?: boolean;
  id?: string;
}

/** A transaction with only the fields the domain engine reads filled in properly. */
export function tx(s: TxSpec): Transaction {
  const id = s.id ?? `t${String(++seq).padStart(4, '0')}`;
  const market = s.market ?? 'OFFSHORE';
  const ccy = market === 'TH' ? 'THB' : 'USD';
  const fee = s.fee ?? ['0.00', '0.00'];
  const wht = s.wht ?? ['0.00', '0.00'];
  const units = new Decimal(s.units);
  const sign = s.type === 'SEL' || s.type === 'EXP' ? -1 : 1;
  const total = (i: 0 | 1) => {
    const g = s.gross[i];
    const f = fee[i];
    if (g === null || f === null) return null;
    return new Decimal(g)
      .plus(new Decimal(f).mul(sign))
      .minus(i === 0 ? wht[0] : wht[1])
      .toFixed(2);
  };
  return {
    id,
    dedupeKey: `INV|${id}`,
    tradeKey: id,
    documentId: 'doc',
    orderId: id,
    market,
    instrument: 'STOCK',
    tradeDate: s.date,
    settlementDate: s.date,
    type: s.type,
    symbol: s.symbol ?? 'AAPL',
    units: s.units,
    unitPrice: '0',
    effectivePrice: units.isZero() ? '0' : new Decimal(s.gross[0]).div(units).toFixed(),
    currency: ccy,
    gross: { ccy: s.gross[0], thb: s.gross[1] },
    feeInclVat: { ccy: fee[0], thb: fee[1] },
    withholdingTax: { ccy: wht[0], thb: wht[1] },
    total: { ccy: total(0)!, thb: total(1) },
    ...(s.gross[1] !== null && !new Decimal(s.gross[0]).isZero()
      ? { impliedFx: new Decimal(s.gross[1]).div(s.gross[0]).toFixed() }
      : {}),
    rowWarnings: [],
    ...(s.excluded ? { excludedReason: 'VOIDED' as const } : {}),
  };
}
