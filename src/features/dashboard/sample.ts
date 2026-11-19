import Decimal from 'decimal.js';
import type { ISODate, Transaction } from '@/domain/types';
import { mondayOf } from '@/domain/performance';
import type { Dividend } from '@/domain/tax/types';
import { addDays, FEE_RATE, samplePlan, SAMPLE_START } from '@/features/demo/samplePlan';
import type { MarketPrices } from './pnlModel';
import { SAMPLE_FX, samplePrice, sampleWeekly } from './samplePrices';

/**
 * "Try with sample data" (spec §6.2 empty state): a synthetic, deterministic portfolio kept in memory only. It is
 * never written to IndexedDB. The trades are the demo plan (`features/demo/samplePlan`): the same ~85 confirmation
 * notes the tour imports, with the same arithmetic as the notes (fee 0.16%, baht per column rounded, total in baht the
 * sum of the rounded columns), so the Dashboard, the Experimental page and the tour show one portfolio. It plays an
 * active Thai investor over Aug 2024 - Nov 2026 (rows dated after today are left out), and the dividends those
 * holdings would pay (15% US withholding). Prices and the baht follow the rough real path (`samplePrices`).
 */

const dec2 = (d: Decimal): string => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
const isoOf = (dmy: string): ISODate => `${dmy.slice(6, 10)}-${dmy.slice(3, 5)}-${dmy.slice(0, 2)}`;

/** The plan's trades up to `today`, as the ledger would read them from the notes. */
export function sampleTransactions(today: ISODate): Transaction[] {
  const out: Transaction[] = [];
  for (const n of samplePlan()) {
    if (n.date > today) break;
    const rate = new Decimal(n.note.fx);
    const thb = (v: Decimal): Decimal => v.mul(rate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    for (const r of n.rows) {
      const units = new Decimal(r.units);
      const gross = units.mul(r.price).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const fee = r.type === 'REW' ? new Decimal(0) : gross.mul(FEE_RATE).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const sign = r.type === 'SEL' ? -1 : 1;
      const id = `sample-${out.length + 1}`;
      const totalThb = thb(gross).plus(thb(fee).mul(sign));
      out.push({
        id,
        dedupeKey: `SAMPLE|${id}`,
        tradeKey: id,
        documentId: 'sample',
        orderId: r.orderId,
        market: 'OFFSHORE',
        instrument: 'STOCK',
        tradeDate: n.date,
        settlementDate: isoOf(r.settle),
        type: r.type,
        symbol: r.symbol,
        exchangeMic: r.mic,
        units: units.toFixed(7),
        unitPrice: r.price,
        effectivePrice: units.isZero() ? '0' : gross.div(units).toFixed(),
        currency: 'USD',
        gross: { ccy: dec2(gross), thb: dec2(thb(gross)) },
        feeInclVat: { ccy: dec2(fee), thb: dec2(thb(fee)) },
        withholdingTax: { ccy: '0.00', thb: '0.00' },
        total: { ccy: dec2(gross.plus(fee.mul(sign))), thb: dec2(totalThb) },
        impliedFx: gross.isZero() ? undefined : rate.toFixed(4),
        rowWarnings: [],
      } as Transaction);
    }
  }
  return out;
}

interface DividendPlan {
  /** Pay months (1-12) and day. */
  months: readonly number[];
  day: number;
  /** Per share from a pay date on, oldest first. */
  perShare: readonly (readonly [ISODate, number])[];
}

const DIVIDENDS: Readonly<Record<string, DividendPlan>> = {
  VOO: {
    months: [3, 6, 9, 12],
    day: 27,
    perShare: [
      ['2023-01-01', 1.6],
      ['2024-06-01', 1.75],
      ['2025-03-01', 1.81],
      ['2026-01-01', 1.85],
    ],
  },
  MSFT: {
    months: [3, 6, 9, 12],
    day: 12,
    perShare: [
      ['2023-01-01', 0.68],
      ['2023-12-01', 0.75],
      ['2024-12-01', 0.83],
      ['2025-12-01', 0.91],
    ],
  },
  KO: {
    months: [4, 7, 10, 12],
    day: 1,
    perShare: [
      ['2023-01-01', 0.46],
      ['2024-04-01', 0.485],
      ['2025-04-01', 0.51],
      ['2026-04-01', 0.53],
    ],
  },
  AAPL: {
    months: [2, 5, 8, 11],
    day: 15,
    perShare: [
      ['2023-01-01', 0.24],
      ['2024-05-01', 0.25],
      ['2025-05-01', 0.26],
      ['2026-05-01', 0.27],
    ],
  },
  GOOGL: {
    months: [3, 6, 9, 12],
    day: 16,
    perShare: [
      ['2024-06-01', 0.2],
      ['2025-06-01', 0.21],
      ['2026-06-01', 0.22],
    ],
  },
  TSM: {
    months: [1, 4, 7, 10],
    day: 10,
    perShare: [
      ['2023-01-01', 0.47],
      ['2024-07-01', 0.59],
      ['2025-01-01', 0.7],
      ['2025-10-01', 0.83],
      ['2026-07-01', 0.95],
    ],
  },
  NVDA: { months: [3, 6, 9, 12], day: 28, perShare: [['2024-06-01', 0.01]] },
  META: {
    months: [3, 6, 9, 12],
    day: 26,
    perShare: [
      ['2024-03-01', 0.5],
      ['2025-03-01', 0.525],
    ],
  },
  AVGO: {
    months: [3, 6, 9, 12],
    day: 30,
    perShare: [
      ['2024-01-01', 0.53],
      ['2025-04-01', 0.59],
    ],
  },
  COST: {
    months: [2, 5, 8, 11],
    day: 14,
    perShare: [
      ['2023-01-01', 1.02],
      ['2024-04-01', 1.16],
      ['2025-04-01', 1.3],
    ],
  },
  JPM: {
    months: [1, 4, 7, 10],
    day: 30,
    perShare: [
      ['2023-01-01', 1.05],
      ['2024-07-01', 1.15],
      ['2025-01-01', 1.25],
      ['2025-07-01', 1.4],
      ['2026-01-01', 1.5],
    ],
  },
  LLY: {
    months: [3, 6, 9, 12],
    day: 10,
    perShare: [
      ['2023-01-01', 1.3],
      ['2025-01-01', 1.5],
    ],
  },
  ORCL: {
    months: [1, 4, 7, 10],
    day: 23,
    perShare: [
      ['2023-01-01', 0.4],
      ['2025-01-01', 0.5],
    ],
  },
  UNH: {
    months: [3, 6, 9, 12],
    day: 17,
    perShare: [
      ['2023-01-01', 2.1],
      ['2025-06-01', 2.21],
    ],
  },
  SCHD: {
    months: [3, 6, 9, 12],
    day: 28,
    perShare: [
      ['2023-01-01', 0.25],
      ['2025-09-01', 0.26],
    ],
  },
};

const WHT = 0.15;

function perShareOn(plan: DividendPlan, date: ISODate): number {
  let v = 0;
  for (const [from, amount] of plan.perShare) if (from <= date) v = amount;
  return v;
}

function nextWeekday(d: ISODate): ISODate {
  const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
  return dow === 6 ? addDays(d, 2) : dow === 0 ? addDays(d, 1) : d;
}

/** What the sample's holdings would have paid, as the Tax page would list them (gross, 15% withheld). */
export function sampleDividends(today: ISODate, txs: readonly Transaction[] = sampleTransactions(today)): Dividend[] {
  const out: Dividend[] = [];
  const startYear = Number(SAMPLE_START.slice(0, 4));
  for (const [symbol, plan] of Object.entries(DIVIDENDS)) {
    const trades = txs.filter((t) => t.symbol === symbol);
    for (let y = startYear; y <= Number(today.slice(0, 4)); y++) {
      for (const m of plan.months) {
        const nominal = `${y}-${String(m).padStart(2, '0')}-${String(plan.day).padStart(2, '0')}`;
        // A pay date on a weekend is paid the next Monday.
        const payDate = nextWeekday(nominal);
        if (payDate > today) continue;
        const exDate = addDays(nominal, -14);
        const units = trades
          .filter((t) => t.tradeDate < exDate)
          .reduce((s, t) => s + (t.type === 'SEL' ? -1 : 1) * Number(t.units), 0);
        const gross = Math.round(units * perShareOn(plan, payDate) * 100) / 100;
        if (gross < 0.01) continue;
        const wht = Math.round(gross * WHT * 100) / 100;
        out.push({
          id: `sample-div-${symbol}-${payDate}`,
          documentId: 'sample',
          symbol,
          payDate,
          exDate,
          grossUSD: gross.toFixed(2),
          whtUSD: wht.toFixed(2),
          whtRate: gross ? String(wht / gross) : '0',
          netUSD: (gross - wht).toFixed(2),
          fxAtPay: samplePrice(SAMPLE_FX, payDate).toFixed(4),
        });
      }
    }
  }
  return out.sort((a, b) => a.payDate.localeCompare(b.payDate));
}

/** Weekly closes for every sample ticker and the baht, as the Experimental page would have stored them. */
export function sampleMarket(today: ISODate, txs: readonly Transaction[] = sampleTransactions(today)): MarketPrices {
  const from = mondayOf(SAMPLE_START);
  const series = (s: string) => ({ rows: sampleWeekly(s, from, today), fetchedOn: today });
  const symbols = [...new Set(txs.map((t) => t.symbol))];
  return { stocks: Object.fromEntries(symbols.map((s) => [s, series(s)])), fx: series(SAMPLE_FX) };
}
