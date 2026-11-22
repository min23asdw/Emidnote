import type { PerfTrade } from '@/domain/performance';
import type { Transaction } from '@/domain/types';

const KIND: Partial<Record<Transaction['type'], PerfTrade['type']>> = {
  BUY: 'BUY',
  SEL: 'SEL',
  REW: 'IN',
  EXC: 'IN',
  EXP: 'OUT',
};

/** Ledger rows as the performance pass reads them; rows that move neither units nor money are left out. */
export function perfTradesOf(txs: readonly Transaction[]): PerfTrade[] {
  return txs.flatMap((t): PerfTrade[] => {
    const type = KIND[t.type];
    if (!type) return [];
    return [
      {
        date: t.tradeDate,
        symbol: t.symbol,
        ...(t.exchangeMic ? { mic: t.exchangeMic } : {}),
        type,
        units: Number(t.units),
        flowTHB: t.total.thb === null ? null : Number(t.total.thb),
        flowUSD: Number(t.total.ccy),
        price: Number(t.effectivePrice),
      },
    ];
  });
}
