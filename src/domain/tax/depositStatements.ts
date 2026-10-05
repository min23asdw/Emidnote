import Decimal from 'decimal.js';
import type { DecStr, DepositRow, DepositStatement, ISODate, Transaction } from '../types';
import type { CashMovement } from './types';

/**
 * M9: cash movements from KKP deposit statements (Dime! Save in THB, Dime! FCD in USD). Derived on every read, never
 * stored, like the monthly statement's dividends. What each row means was checked on the owner's statements:
 *
 * - Save "Transfer-out" via KKAPI is new THB sent to the Dime USD account: over a year their sum (≈ ฿320k) matched
 *   purchases − sale proceeds (≈ ฿349k), and 30 of 218 fall on weekends with no trade, so they are top-ups, not
 *   payments per order. → THB_TO_USD. The statement has no USD amount, so USD = THB ÷ the rate of the user's next
 *   offshore trade (Dime's own rate on its notes), and the movement says so.
 * - Save "Transfer-out" via DIME and FCD "Transfer-in" via DIME on the same day are one exchange (฿4,000.55 →
 *   $126.28, 31.68 THB/USD): money changes currency inside Thailand. Not counted; its rate prices the USD later sent
 *   out of the FCD.
 * - FCD "Transfer-out" via DIME is USD sent to the Dime USD account abroad. → DEPOSIT_USD.
 * - FCD "Transfer-in" via DIME with no exchange that day is USD that came from abroad into a Thai account: money
 *   brought into Thailand. → USD_TO_THB, marked as a remittance (it needs a BOT rate, which the allocator asks for).
 * - PromptPay transfers from other banks, Thai bank interest (taxed at source in Thailand), bill payments and card
 *   purchases are not foreign income or capital, so they are skipped and counted.
 * - Anything else that touches Dime (a Save transfer-in from KKAPI/DIME could be money coming home in baht) can't be
 *   valued from the statement alone, so it is listed for the user to record by hand.
 */

export interface DepositInput {
  documentId: string;
  fileName?: string;
  deposit: DepositStatement;
}

export type DepositSkip = 'FROM_OTHER_BANK' | 'THAI_INTEREST' | 'PAYMENT' | 'EXCHANGE' | 'OTHER';

export interface DepositReviewRow {
  documentId: string;
  product: DepositStatement['product'];
  date: ISODate;
  amount: DecStr;
  channel?: string;
  /** NO_RATE: a THB top-up with no offshore trade within the window to convert it. */
  reason: 'MAYBE_HOME_THB' | 'UNKNOWN_OUT' | 'NO_RATE';
}

export interface DepositReport {
  /** Statements read, after dropping copies (the Thai and English versions of one period). */
  statements: {
    documentId: string;
    product: DepositStatement['product'];
    account: string;
    from: ISODate;
    to: ISODate;
    openingBalance: DecStr;
    closingBalance: DecStr;
  }[];
  /** Save → FCD exchanges found (same-day pairs): THB paid, USD received, THB per USD. */
  exchanges: { date: ISODate; thb: DecStr; usd: DecStr; rate: DecStr }[];
  /** Rows dropped because another copy already had them. */
  duplicateRows: number;
  counted: number;
  skipped: Record<DepositSkip, number>;
  review: DepositReviewRow[];
  /** Periods a statement covers; the principal estimate is not used inside them. */
  covered: { from: ISODate; to: ISODate }[];
}

export interface DepositResult {
  movements: CashMovement[];
  report: DepositReport;
}

/** How far after a top-up the next trade may be (weekends, holidays, money left a few days). */
const NEXT_TRADE_DAYS = 10;
/** Else the latest earlier trade, within this many days. */
const PREV_TRADE_DAYS = 30;
const DAY = 86_400_000;
const days = (a: ISODate, b: ISODate) => (Date.parse(b) - Date.parse(a)) / DAY;

/** THB per USD of the user's offshore trades, per trade day (Σ THB ÷ Σ USD of the gross amounts). */
export function tradeRates(txs: readonly Transaction[]): [ISODate, Decimal][] {
  const byDay = new Map<ISODate, { usd: Decimal; thb: Decimal }>();
  for (const t of txs) {
    if (t.excludedReason || t.market !== 'OFFSHORE' || t.gross.thb === null) continue;
    const usd = new Decimal(t.gross.ccy);
    if (usd.lte(0)) continue;
    const cur = byDay.get(t.tradeDate) ?? { usd: new Decimal(0), thb: new Decimal(0) };
    byDay.set(t.tradeDate, { usd: cur.usd.plus(usd), thb: cur.thb.plus(t.gross.thb) });
  }
  return [...byDay].map(([d, v]): [ISODate, Decimal] => [d, v.thb.div(v.usd)]).sort(([a], [b]) => a.localeCompare(b));
}

function rateFor(date: ISODate, rates: readonly [ISODate, Decimal][]): { rate: Decimal; on: ISODate } | null {
  const next = rates.find(([d]) => d >= date);
  if (next && days(date, next[0]) <= NEXT_TRADE_DAYS) return { rate: next[1], on: next[0] };
  const prev = [...rates].reverse().find(([d]) => d < date);
  if (prev && days(prev[0], date) <= PREV_TRADE_DAYS) return { rate: prev[1], on: prev[0] };
  return null;
}

interface Row extends DepositRow {
  documentId: string;
  product: DepositStatement['product'];
  account: string;
}

/** Rows of every statement once: the same account's rows are matched by date, amount and running balance. */
function uniqueRows(inputs: readonly DepositInput[]): { rows: Row[]; duplicates: number; used: DepositInput[] } {
  const seen = new Map<string, number>();
  const rows: Row[] = [];
  const used: DepositInput[] = [];
  let duplicates = 0;
  for (const s of [...inputs].sort((a, b) => a.documentId.localeCompare(b.documentId))) {
    const local = new Map<string, number>();
    let added = 0;
    for (const r of s.deposit.rows) {
      const key = [s.deposit.product, s.deposit.accountNoMasked, r.date, r.amount, r.balance].join('|');
      const n = (local.get(key) ?? 0) + 1;
      local.set(key, n);
      if ((seen.get(key) ?? 0) >= n) {
        duplicates++;
        continue;
      }
      seen.set(key, n);
      rows.push({ ...r, documentId: s.documentId, product: s.deposit.product, account: s.deposit.accountNoMasked });
      added++;
    }
    if (added > 0 || s.deposit.rows.length === 0) used.push(s);
  }
  return { rows: rows.sort((a, b) => a.date.localeCompare(b.date)), duplicates, used };
}

const isDime = (r: Row) => r.channel === 'DIME';

export function movementsFromDeposits(
  inputs: readonly DepositInput[],
  transactions: readonly Transaction[],
): DepositResult {
  const { rows, duplicates, used } = uniqueRows(inputs);
  const rates = tradeRates(transactions);
  const skipped: Record<DepositSkip, number> = {
    FROM_OTHER_BANK: 0,
    THAI_INTEREST: 0,
    PAYMENT: 0,
    EXCHANGE: 0,
    OTHER: 0,
  };
  const review: DepositReviewRow[] = [];
  const movements: CashMovement[] = [];
  const fileOf = new Map(inputs.map((i) => [i.documentId, i]));
  const evidence = (r: Row) => {
    const s = fileOf.get(r.documentId)?.deposit;
    return `KKP Dime! ${r.product === 'SAVE' ? 'Save' : 'FCD'} ${r.account} ${s?.from ?? ''}–${s?.to ?? ''} p.${r.page}`;
  };
  const toReview = (r: Row, reason: DepositReviewRow['reason']) =>
    review.push({
      documentId: r.documentId,
      product: r.product,
      date: r.date,
      amount: r.amount,
      reason,
      ...(r.channel ? { channel: r.channel } : {}),
    });

  // Same-day Save → FCD exchanges: pair them in order, and remember each rate for USD later sent out of the FCD.
  const saveToDime = rows.filter((r) => r.product === 'SAVE' && r.kind === 'TRANSFER_OUT' && isDime(r));
  const fcdFromDime = rows.filter((r) => r.product === 'FCD' && r.kind === 'TRANSFER_IN' && isDime(r));
  const paired = new Set<Row>();
  const exchangeRates: [ISODate, Decimal][] = [];
  const exchanges: DepositReport['exchanges'] = [];
  for (const out of saveToDime) {
    const into = fcdFromDime.find((r) => r.date === out.date && !paired.has(r));
    if (!into) continue;
    paired.add(out).add(into);
    const rate = new Decimal(out.amount).abs().div(into.amount);
    exchangeRates.push([out.date, rate]);
    exchanges.push({
      date: out.date,
      thb: new Decimal(out.amount).abs().toFixed(2),
      usd: new Decimal(into.amount).toFixed(2),
      rate: rate.toFixed(4),
    });
  }
  const fcdRate = (date: ISODate) => [...exchangeRates].reverse().find(([d]) => d <= date)?.[1];

  // Save top-ups to the Dime USD account, one movement per day.
  const topUps = new Map<ISODate, Row[]>();

  for (const r of rows) {
    if (paired.has(r)) {
      skipped.EXCHANGE++;
      continue;
    }
    if (r.kind === 'INTEREST') {
      skipped.THAI_INTEREST++;
      continue;
    }
    if (r.kind === 'TRANSFER_IN_OTHER_BANK') {
      skipped.FROM_OTHER_BANK++;
      continue;
    }
    if (r.kind === 'BILL_PAYMENT' || r.kind === 'WITHDRAWAL_PURCHASE') {
      skipped.PAYMENT++;
      continue;
    }
    if (r.product === 'SAVE') {
      if (r.kind === 'TRANSFER_OUT' && r.channel === 'KKAPI') {
        topUps.set(r.date, [...(topUps.get(r.date) ?? []), r]);
      } else if (r.kind === 'TRANSFER_IN' && (r.channel === 'KKAPI' || isDime(r))) toReview(r, 'MAYBE_HOME_THB');
      else if (r.kind === 'TRANSFER_OUT' && isDime(r)) toReview(r, 'UNKNOWN_OUT');
      else skipped.OTHER++;
      continue;
    }
    // FCD (USD)
    if (r.kind === 'TRANSFER_OUT' && isDime(r)) {
      const usd = new Decimal(r.amount).abs();
      const rate = fcdRate(r.date);
      movements.push({
        id: `dep_${r.documentId.slice(0, 12)}_${r.date}_${r.balance}`,
        date: r.date,
        kind: 'DEPOSIT_USD',
        amountUSD: usd.toFixed(2),
        ...(rate ? { amountTHB: usd.mul(rate).toFixed(2), fx: rate.toFixed(6) } : {}),
        isRemittanceToThailand: false,
        source: 'PARSED',
        evidenceRef: evidence(r),
        note: 'Dime! FCD → Dime USD',
      });
    } else if (r.kind === 'TRANSFER_IN' && isDime(r)) {
      movements.push({
        id: `dep_${r.documentId.slice(0, 12)}_${r.date}_${r.balance}`,
        date: r.date,
        kind: 'USD_TO_THB',
        amountUSD: new Decimal(r.amount).toFixed(2),
        isRemittanceToThailand: true,
        source: 'PARSED',
        evidenceRef: evidence(r),
        note: 'Dime USD → Dime! FCD (Thailand)',
      });
    } else if (r.kind === 'TRANSFER_OUT') toReview(r, 'UNKNOWN_OUT');
    else skipped.OTHER++;
  }

  for (const [date, list] of topUps) {
    const thb = list.reduce((s, r) => s.plus(new Decimal(r.amount).abs()), new Decimal(0));
    const found = rateFor(date, rates);
    if (!found) {
      for (const r of list) toReview(r, 'NO_RATE');
      continue;
    }
    movements.push({
      id: `dep_save_${date}`,
      date,
      kind: 'THB_TO_USD',
      amountTHB: thb.toFixed(2),
      amountUSD: thb.div(found.rate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
      fx: found.rate.toFixed(6),
      isRemittanceToThailand: false,
      source: 'PARSED',
      evidenceRef: evidence(list[0]!),
      note: `Dime! Save → Dime USD (${list.length}); USD at the trade rate of ${found.on}`,
    });
  }

  const counted = rows.length - review.length - Object.values(skipped).reduce((a, b) => a + b, 0);
  return {
    movements: movements.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)),
    report: {
      statements: used.map((s) => ({
        documentId: s.documentId,
        product: s.deposit.product,
        account: s.deposit.accountNoMasked,
        from: s.deposit.from,
        to: s.deposit.to,
        openingBalance: s.deposit.openingBalance,
        closingBalance: s.deposit.closingBalance,
      })),
      exchanges,
      duplicateRows: duplicates,
      counted,
      skipped,
      review,
      covered: mergePeriods(used.map((s) => ({ from: s.deposit.from, to: s.deposit.to }))),
    },
  };
}

function mergePeriods(list: { from: ISODate; to: ISODate }[]): { from: ISODate; to: ISODate }[] {
  const out: { from: ISODate; to: ISODate }[] = [];
  for (const p of [...list].sort((a, b) => a.from.localeCompare(b.from))) {
    const last = out[out.length - 1];
    if (last && days(last.to, p.from) <= 1)
      out[out.length - 1] = { from: last.from, to: p.to > last.to ? p.to : last.to };
    else out.push({ ...p });
  }
  return out;
}

export const isCovered = (date: ISODate, covered: readonly { from: ISODate; to: ISODate }[]): boolean =>
  covered.some((p) => date >= p.from && date <= p.to);
