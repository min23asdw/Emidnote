import Decimal from 'decimal.js';
import type { ISODate, Transaction, TxType } from '@/domain/types';

/**
 * "Try with sample data" (spec §6.2 empty state): a synthetic, deterministic portfolio kept in memory only. It is
 * never written to IndexedDB and contains no real tickers' real trades — just plausible shapes for every widget.
 */

/** mulberry32: tiny seeded PRNG, so the sample looks the same on every visit. */
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TICKERS: { symbol: string; mic: string; price: number; vol: number; weight: number }[] = [
  { symbol: 'VOO', mic: 'ARCX', price: 480, vol: 0.012, weight: 5 },
  { symbol: 'NVDA', mic: 'XNAS', price: 110, vol: 0.03, weight: 4 },
  { symbol: 'MSFT', mic: 'XNAS', price: 410, vol: 0.015, weight: 3 },
  { symbol: 'GOOGL', mic: 'XNAS', price: 165, vol: 0.018, weight: 3 },
  { symbol: 'TSM', mic: 'XNYS', price: 170, vol: 0.022, weight: 2 },
  { symbol: 'KO', mic: 'XNYS', price: 62, vol: 0.008, weight: 1 },
  { symbol: 'AMZN', mic: 'XNAS', price: 180, vol: 0.02, weight: 2 },
  { symbol: 'SBLK', mic: 'XNAS', price: 19, vol: 0.025, weight: 1 },
  { symbol: 'PLTR', mic: 'XNAS', price: 30, vol: 0.04, weight: 1 },
];

const iso = (d: Date): ISODate => d.toISOString().slice(0, 10);

export function sampleTransactions(today: ISODate): Transaction[] {
  const rand = rng(20240826);
  const out: Transaction[] = [];
  const prices = new Map(TICKERS.map((t) => [t.symbol, t.price]));
  const held = new Map<string, Decimal>();
  let fx = 34.2;
  const start = new Date(Date.UTC(Number(today.slice(0, 4)) - 2, Number(today.slice(5, 7)) - 1, 1));
  const end = new Date(`${today}T00:00:00Z`);
  const totalWeight = TICKERS.reduce((s, t) => s + t.weight, 0);
  let n = 0;

  const push = (date: Date, symbol: string, mic: string, type: TxType, units: Decimal, price: number) => {
    const gross = units.mul(price).toDecimalPlaces(2);
    const fee =
      type === 'REW' ? new Decimal(0) : Decimal.max(new Decimal('0.01'), gross.mul('0.0015').toDecimalPlaces(2));
    const sign = type === 'SEL' ? -1 : 1;
    const rate = new Decimal(fx.toFixed(4));
    const id = `sample-${++n}`;
    const thb = (v: Decimal) => v.mul(rate).toDecimalPlaces(2).toFixed(2);
    out.push({
      id,
      dedupeKey: `SAMPLE|${id}`,
      tradeKey: id,
      documentId: 'sample',
      orderId: String(100000 + n),
      market: 'OFFSHORE',
      instrument: 'STOCK',
      tradeDate: iso(date),
      settlementDate: iso(date),
      type,
      symbol,
      exchangeMic: mic,
      units: units.toFixed(7),
      unitPrice: price.toFixed(2),
      effectivePrice: units.isZero() ? '0' : gross.div(units).toFixed(),
      currency: 'USD',
      gross: { ccy: gross.toFixed(2), thb: thb(gross) },
      feeInclVat: { ccy: fee.toFixed(2), thb: thb(fee) },
      withholdingTax: { ccy: '0.00', thb: '0.00' },
      total: { ccy: gross.plus(fee.mul(sign)).toFixed(2), thb: thb(gross.plus(fee.mul(sign))) },
      impliedFx: gross.isZero() ? undefined : rate.toFixed(4),
      rowWarnings: [],
    } as Transaction);
  };

  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const dow = d.getUTCDay();
    // prices and FX drift every day
    for (const t of TICKERS) prices.set(t.symbol, prices.get(t.symbol)! * (1 + (rand() - 0.47) * 2 * t.vol));
    fx = Math.min(37, Math.max(31.5, fx + (rand() - 0.5) * 0.12));
    if (dow === 0 || dow === 6) continue;
    // a weekly DCA habit (mostly Mondays), plus occasional dip buys
    const buyToday = (dow === 1 && rand() < 0.85) || rand() < 0.06;
    if (buyToday) {
      const k = 1 + Math.floor(rand() * 2);
      for (let i = 0; i < k; i++) {
        let r = rand() * totalWeight;
        const t = TICKERS.find((x) => (r -= x.weight) < 0) ?? TICKERS[0]!;
        const price = prices.get(t.symbol)!;
        const thbBudget = 500 + Math.round(rand() * 6) * 250;
        const units = new Decimal(thbBudget / fx / price).toDecimalPlaces(7);
        push(d, t.symbol, t.mic, 'BUY', units, price);
        held.set(t.symbol, (held.get(t.symbol) ?? new Decimal(0)).plus(units));
      }
    }
    // now and then take some profit
    if (rand() < 0.012) {
      const t = TICKERS[Math.floor(rand() * TICKERS.length)]!;
      const h = held.get(t.symbol);
      if (h?.gt(0)) {
        const units = h.mul(0.3 + rand() * 0.5).toDecimalPlaces(7);
        push(d, t.symbol, t.mic, 'SEL', units, prices.get(t.symbol)!);
        held.set(t.symbol, h.minus(units));
      }
    }
    if (rand() < 0.003) push(d, 'KO', 'XNYS', 'REW', new Decimal('0.0500000'), 0);
  }
  return out;
}
