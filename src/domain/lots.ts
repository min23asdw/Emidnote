import { DEven as D, type Dec, ZERO_EVEN as ZERO, str } from '@/domain/decimal';
import type { CostMethod, DecStr, ISODate, Money2, Transaction, TxType } from './types';

/**
 * Cost lots and realized matches (spec §5.1–§5.2). Pure: transactions in, lots/matches/positions out, so the
 * Dashboard, the Tax page, the Excel export and the real-file harness all share one result.
 */

/**
 * Proportional shares (cost of part of a lot, proceeds of part of a sale) are cut to 20 decimal places, so the
 * remainder that the last part takes is an exact subtraction and the parts always add up to the whole.
 */
const SHARE_DP = 20;
/**
 * Each document prints units to 7 places, so selling out can leave 1–2 × 0.0000001 units either way (seen on real
 * files). Up to this much, a sale that empties the position is taken as closing it exactly.
 */
export const DUST_UNITS = '0.000001';
const DUST = new D(DUST_UNITS);
/**
 * …and only when the crumb is under 1% of the units sold: selling 1.4274768 and leaving 0.0000001 is rounding,
 * selling 0.0000001 out of 0.0000002 is a real partial sale (fast-check found this case).
 */
const DUST_SHARE = new D('0.01');
const isCrumb = (crumb: Dec, sold: Dec): boolean => crumb.gt(0) && crumb.lte(DUST) && crumb.lt(sold.mul(DUST_SHARE));
const share = (whole: Dec, part: Dec, of: Dec): Dec => whole.mul(part).div(of).toDecimalPlaces(SHARE_DP);

export type Market = Transaction['market'];

export interface Lot {
  id: string;
  market: Market;
  symbol: string;
  /** USD offshore, THB for Thai stocks; the `*Ccy` amounts are in this currency. */
  currency: string;
  openTxId: string;
  openDate: ISODate;
  origin: 'BUY' | 'REW' | 'EXC';
  unitsOpen: DecStr;
  unitsRemaining: DecStr;
  /** gross + fee at purchase (spec §5.1: buy fees are part of the cost). */
  costCcy: DecStr;
  costTHB: DecStr;
  costRemainingCcy: DecStr;
  costRemainingTHB: DecStr;
  /** gross.thb / gross.ccy of the opening trade; null when gross is 0 (a free reward share). */
  fxAtOpen: DecStr | null;
  /** REW with a zero cost in the document (tax note in spec §7.3). */
  zeroCostReward?: true;
}

export interface RealizedMatch {
  sellTxId: string;
  /** `avg:<market>|<symbol>` under AVERAGE. */
  lotId: string;
  market: Market;
  symbol: string;
  currency: string;
  sellDate: ISODate;
  /** null under AVERAGE (a pool has no single purchase date). */
  openDate: ISODate | null;
  units: DecStr;
  proceedsCcy: DecStr;
  proceedsTHB: DecStr;
  costCcy: DecStr;
  costTHB: DecStr;
  gainCcy: DecStr;
  gainTHB: DecStr;
  /** Part of gainTHB due to the exchange rate: costCcy × (fxSell − fxBuy) (spec §5.2). */
  fxComponentTHB: DecStr;
  /** gainTHB − fxComponentTHB: the part due to the share price. */
  priceComponentTHB: DecStr;
  method: CostMethod;
}

export interface Position {
  market: Market;
  symbol: string;
  currency: string;
  instrument: Transaction['instrument'];
  units: DecStr;
  costBasisCcy: DecStr;
  costBasisTHB: DecStr;
  avgCostCcy: DecStr;
  firstBuy: ISODate;
  lastBuy: ISODate;
  buyCount: number;
  /** effectivePrice of the last own trade (spec §5.3 price source 3). */
  lastPrice: DecStr;
  lastTradeDate: ISODate;
  lastFx: DecStr | null;
}

export type LedgerWarning =
  | { kind: 'OVERSELL'; txId: string; market: Market; symbol: string; units: DecStr }
  | { kind: 'THB_MISSING'; txId: string; market: Market; symbol: string }
  | { kind: 'SPECIFIC_ID_INVALID'; txId: string; market: Market; symbol: string; reason: string }
  | { kind: 'UNSUPPORTED_TYPE'; txId: string; market: Market; symbol: string; type: TxType }
  | { kind: 'ROUNDING_DUST'; txId: string; market: Market; symbol: string; units: DecStr; dust: 'SHORT' | 'SWEPT' };

/** A stock split or reverse split: units × ratio from `date`, total cost unchanged (spec §5.1). */
export interface Split {
  market: Market;
  symbol: string;
  date: ISODate;
  ratio: DecStr;
}

/** SPECIFIC_ID: the lots the user chose for a sale (spec §5.1, chosen on the Tax page). */
export type SpecificChoices = Record<string, { lotId: string; units: DecStr }[]>;

export interface LedgerInput {
  transactions: readonly Transaction[];
  method: CostMethod;
  splits?: readonly Split[];
  specific?: SpecificChoices;
}

export interface LedgerResult {
  method: CostMethod;
  /** Every lot ever opened (FIFO / SPECIFIC_ID); empty under AVERAGE. */
  lots: Lot[];
  matches: RealizedMatch[];
  /** Holdings with units > 0, ordered by market then symbol. */
  positions: Position[];
  /** The splits applied, oldest first: a price quoted before one is in old shares (see `unrealized`). */
  splits: Split[];
  /** Sales that found nothing to match (missing earlier documents, or a short option). */
  unmatched: {
    txId: string;
    sellDate: ISODate;
    market: Market;
    symbol: string;
    units: DecStr;
    proceedsCcy: DecStr;
    proceedsTHB: DecStr;
  }[];
  warnings: LedgerWarning[];
  /**
   * Rounding crumbs absorbed when a sale closed a position (≤ DUST_UNITS): SHORT = sold slightly more than the
   * documents add up to; SWEPT = a leftover crumb closed into that sale. Σ matched + Σ unmatched + Σ SHORT − Σ SWEPT
   * = Σ units sold.
   */
  dust: { txId: string; market: Market; symbol: string; kind: 'SHORT' | 'SWEPT'; units: DecStr }[];
}

/** Row types that open a position (add units) and that close one; every units walk in the app uses these. */
export const OPENS: ReadonlySet<TxType> = new Set<TxType>(['BUY', 'REW', 'EXC']);
export const CLOSES: ReadonlySet<TxType> = new Set<TxType>(['SEL', 'EXP']);

export const positionKey = (market: Market, symbol: string): string => `${market}|${symbol}`;

/**
 * Dime's order number is a 6-digit counter that wraps at 1,000,000 (owner's files: one trading day never spans more
 * than ~350k numbers, and 215 of 221 consecutive trading days move forward). Within one day the orders therefore run
 * from just after the largest gap between their numbers, around the circle.
 */
const ORDER_COUNTER = 1_000_000;
const COUNTER_ID = /^\d{6}$/;

/** Position of each counter-style order number within its own trade date and market (0 = placed first). */
function sameDayOrderRanks(txs: readonly Transaction[]): Map<string, number> {
  const groups = new Map<string, Set<number>>();
  for (const t of txs) {
    if (!COUNTER_ID.test(t.orderId)) continue;
    const key = `${t.market}|${t.tradeDate}`;
    groups.set(key, (groups.get(key) ?? new Set()).add(Number(t.orderId)));
  }
  const ranks = new Map<string, number>();
  for (const [key, set] of groups) {
    const ids = [...set].sort((a, b) => a - b);
    // The day starts right after the widest forward gap (the wrap from 999999 to 000000 when the day crosses it).
    let start = ids[0]!;
    let widest = -1;
    ids.forEach((id, i) => {
      const next = ids[(i + 1) % ids.length]!;
      const gap = (next - id + ORDER_COUNTER) % ORDER_COUNTER || ORDER_COUNTER;
      if (gap > widest) {
        widest = gap;
        start = next;
      }
    });
    for (const id of ids) ranks.set(`${key}|${id}`, (id - start + ORDER_COUNTER) % ORDER_COUNTER);
  }
  return ranks;
}

/**
 * Chronological, and on one day openings before closings: a sale can't use shares bought later that day otherwise.
 * Several openings on one day go in the order they were placed (order number), so FIFO names the right purchase and
 * invoice as the cost of a sale; rows without a counter-style number keep the stable id order.
 */
function chronological(txs: readonly Transaction[]): Transaction[] {
  const rank = (t: Transaction) => (OPENS.has(t.type) ? 0 : 1);
  const placed = sameDayOrderRanks(txs);
  const orderRank = (t: Transaction) => placed.get(`${t.market}|${t.tradeDate}|${Number(t.orderId)}`);
  // Rows without a counter-style number go after those with one: a missing rank is not a tie, or the comparator
  // would not be transitive (A < C by order, but both tie with B).
  const byOrder = (a: Transaction, b: Transaction) => {
    const ra = orderRank(a) ?? Infinity;
    const rb = orderRank(b) ?? Infinity;
    return ra === rb ? 0 : ra < rb ? -1 : 1;
  };
  return [...txs].sort(
    (a, b) =>
      a.tradeDate.localeCompare(b.tradeDate) ||
      rank(a) - rank(b) ||
      byOrder(a, b) ||
      a.settlementDate.localeCompare(b.settlementDate) ||
      a.id.localeCompare(b.id),
  );
}

interface Book {
  market: Market;
  symbol: string;
  currency: string;
  instrument: Transaction['instrument'];
  lots: MutableLot[]; // FIFO / SPECIFIC_ID
  pool: { units: Dec; costCcy: Dec; costTHB: Dec }; // AVERAGE
  firstBuy?: ISODate;
  lastBuy?: ISODate;
  buyCount: number;
  lastPrice: DecStr;
  lastTradeDate: ISODate;
  lastFx: DecStr | null;
}

interface MutableLot {
  lot: Lot;
  units: Dec;
  costCcy: Dec;
  costTHB: Dec;
}

function thbOf(m: Money2, onMissing: () => void): Dec {
  if (m.thb === null) {
    onMissing();
    return ZERO;
  }
  return new D(m.thb);
}

interface SalePart {
  lotId: string;
  openDate: ISODate | null;
  units: Dec;
  costCcy: Dec;
  costTHB: Dec;
  fxBuy: Dec | null;
}

const lotPart = (m: MutableLot, got: { units: Dec; costCcy: Dec; costTHB: Dec }): SalePart => ({
  lotId: m.lot.id,
  openDate: m.lot.openDate,
  ...got,
  fxBuy: m.lot.fxAtOpen ? new D(m.lot.fxAtOpen) : null,
});

const poolFx = (p: Book['pool']): Dec | null => (p.costCcy.isZero() ? null : p.costTHB.div(p.costCcy));
const unitsInLots = (b: Book): Dec => b.lots.reduce((s, l) => s.plus(l.units), ZERO);

const fxOf = (t: Transaction): Dec | null => {
  const ccy = new D(t.gross.ccy);
  if (ccy.isZero() || t.gross.thb === null) return null;
  return new D(t.gross.thb).div(ccy);
};

export function runLedger(input: LedgerInput): LedgerResult {
  const { method } = input;
  const books = new Map<string, Book>();
  const lots: Lot[] = [];
  const matches: RealizedMatch[] = [];
  const unmatched: LedgerResult['unmatched'] = [];
  const warnings: LedgerWarning[] = [];
  const dust: LedgerResult['dust'] = [];
  const lotsById = new Map<string, MutableLot>();

  const bookOf = (t: Transaction): Book => {
    const key = positionKey(t.market, t.symbol);
    let b = books.get(key);
    if (!b) {
      b = {
        market: t.market,
        symbol: t.symbol,
        currency: t.currency,
        instrument: t.instrument,
        lots: [],
        pool: { units: ZERO, costCcy: ZERO, costTHB: ZERO },
        buyCount: 0,
        lastPrice: t.effectivePrice,
        lastTradeDate: t.tradeDate,
        lastFx: null,
      };
      books.set(key, b);
    }
    return b;
  };

  const splits = [...(input.splits ?? [])].sort((a, b) => a.date.localeCompare(b.date));
  let nextSplit = 0;
  const applySplitsUpTo = (date: ISODate) => {
    while (nextSplit < splits.length && splits[nextSplit]!.date <= date) {
      const s = splits[nextSplit++]!;
      const b = books.get(positionKey(s.market, s.symbol));
      if (!b) continue;
      const r = new D(s.ratio);
      for (const l of b.lots) {
        l.units = l.units.mul(r);
        // unitsOpen follows the same scale as unitsRemaining, so remaining never exceeds open.
        l.lot.unitsOpen = str(new D(l.lot.unitsOpen).mul(r));
      }
      b.pool.units = b.pool.units.mul(r);
      // The last own price follows the shares: a 3-for-1 split makes 84 per old share 28 per new one.
      if (!r.isZero()) b.lastPrice = str(new D(b.lastPrice).div(r));
    }
  };

  const open = (t: Transaction, b: Book) => {
    const missing = () => warnings.push({ kind: 'THB_MISSING', txId: t.id, market: t.market, symbol: t.symbol });
    const costCcy = new D(t.gross.ccy).plus(t.feeInclVat.ccy);
    const costTHB = thbOf(t.gross, missing).plus(thbOf(t.feeInclVat, missing));
    const units = new D(t.units);
    const fx = fxOf(t);
    b.firstBuy ??= t.tradeDate;
    b.lastBuy = t.tradeDate;
    b.buyCount++;
    if (method === 'AVERAGE') {
      b.pool = {
        units: b.pool.units.plus(units),
        costCcy: b.pool.costCcy.plus(costCcy),
        costTHB: b.pool.costTHB.plus(costTHB),
      };
      return;
    }
    const lot: Lot = {
      id: `lot:${t.id}`,
      market: t.market,
      symbol: t.symbol,
      currency: t.currency,
      openTxId: t.id,
      openDate: t.tradeDate,
      origin: t.type as Lot['origin'],
      unitsOpen: t.units,
      unitsRemaining: t.units,
      costCcy: str(costCcy),
      costTHB: str(costTHB),
      costRemainingCcy: str(costCcy),
      costRemainingTHB: str(costTHB),
      fxAtOpen: fx ? str(fx) : null,
      ...(t.type === 'REW' && costCcy.isZero() ? { zeroCostReward: true as const } : {}),
    };
    const m: MutableLot = { lot, units, costCcy, costTHB };
    lots.push(lot);
    b.lots.push(m);
    lotsById.set(lot.id, m);
  };

  /** Take `units` from one lot; when the lot empties, it gives its whole remaining cost (no rounding drift). */
  const take = (m: MutableLot, units: Dec) => {
    const all = units.gte(m.units);
    const taken = all ? m.units : units;
    const costCcy = all ? m.costCcy : share(m.costCcy, units, m.units);
    const costTHB = all ? m.costTHB : share(m.costTHB, units, m.units);
    m.units = all ? ZERO : m.units.minus(units);
    m.costCcy = m.costCcy.minus(costCcy);
    m.costTHB = m.costTHB.minus(costTHB);
    return { units: taken, costCcy, costTHB };
  };

  const close = (t: Transaction, b: Book) => {
    const missing = () => warnings.push({ kind: 'THB_MISSING', txId: t.id, market: t.market, symbol: t.symbol });
    const sellUnits = new D(t.units);
    const netCcy = new D(t.gross.ccy).minus(t.feeInclVat.ccy).minus(t.withholdingTax.ccy);
    const netTHB = thbOf(t.gross, missing).minus(thbOf(t.feeInclVat, missing)).minus(thbOf(t.withholdingTax, missing));
    const fxSell = fxOf(t);
    const parts: SalePart[] = [];
    let left = sellUnits;

    if (method === 'AVERAGE') {
      const p = b.pool;
      const units = D.min(left, p.units);
      if (units.gt(0)) {
        const all = units.gte(p.units);
        const costCcy = all ? p.costCcy : share(p.costCcy, units, p.units);
        const costTHB = all ? p.costTHB : share(p.costTHB, units, p.units);
        const fxBuy = poolFx(p);
        b.pool = {
          units: all ? ZERO : p.units.minus(units),
          costCcy: p.costCcy.minus(costCcy),
          costTHB: p.costTHB.minus(costTHB),
        };
        parts.push({ lotId: `avg:${positionKey(b.market, b.symbol)}`, openDate: null, units, costCcy, costTHB, fxBuy });
        left = left.minus(units);
      }
    } else {
      const chosen = method === 'SPECIFIC_ID' ? input.specific?.[t.id] : undefined;
      if (chosen) {
        const invalid = validateChoice(chosen, b, t, lotsById);
        if (invalid) {
          warnings.push({
            kind: 'SPECIFIC_ID_INVALID',
            txId: t.id,
            market: t.market,
            symbol: t.symbol,
            reason: invalid,
          });
        } else {
          for (const c of chosen) {
            const m = lotsById.get(c.lotId)!;
            const got = take(m, new D(c.units));
            parts.push(lotPart(m, got));
            left = left.minus(c.units);
          }
        }
      }
      // FIFO (and the remainder of a SPECIFIC_ID sale): oldest lot first, partial lots allowed.
      for (const m of b.lots) {
        if (left.lte(0)) break;
        if (m.units.lte(0)) continue;
        const got = take(m, D.min(left, m.units));
        parts.push(lotPart(m, got));
        left = left.minus(got.units);
      }
    }

    if (parts.length > 0) {
      const crumb = (kind: 'SHORT' | 'SWEPT', units: Dec) => {
        dust.push({ txId: t.id, market: t.market, symbol: t.symbol, kind, units: str(units) });
        warnings.push({
          kind: 'ROUNDING_DUST',
          txId: t.id,
          market: t.market,
          symbol: t.symbol,
          units: str(units),
          dust: kind,
        });
      };
      if (isCrumb(left, sellUnits)) {
        crumb('SHORT', left);
        left = ZERO;
      }
      const rest = method === 'AVERAGE' ? b.pool.units : unitsInLots(b);
      if (left.lte(0) && isCrumb(rest, sellUnits)) {
        crumb('SWEPT', rest);
        if (method === 'AVERAGE') {
          const p = b.pool;
          parts.push({
            lotId: `avg:${positionKey(b.market, b.symbol)}`,
            openDate: null,
            units: p.units,
            costCcy: p.costCcy,
            costTHB: p.costTHB,
            fxBuy: poolFx(p),
          });
          b.pool = { units: ZERO, costCcy: ZERO, costTHB: ZERO };
        } else {
          for (const m of b.lots.filter((l) => l.units.gt(0))) {
            parts.push(lotPart(m, take(m, m.units)));
          }
        }
      }
    }

    // Proceeds are shared by units; when the sale is fully matched the last part takes the remainder, so the parts
    // add up to the document's net amount exactly.
    let givenCcy = ZERO;
    let givenTHB = ZERO;
    parts.forEach((p, i) => {
      const last = i === parts.length - 1 && left.lte(0);
      const proceedsCcy = last ? netCcy.minus(givenCcy) : share(netCcy, p.units, sellUnits);
      const proceedsTHB = last ? netTHB.minus(givenTHB) : share(netTHB, p.units, sellUnits);
      givenCcy = givenCcy.plus(proceedsCcy);
      givenTHB = givenTHB.plus(proceedsTHB);
      const gainTHB = proceedsTHB.minus(p.costTHB);
      const fxComponent = fxSell && p.fxBuy ? p.costCcy.mul(fxSell.minus(p.fxBuy)).toDecimalPlaces(SHARE_DP) : ZERO;
      matches.push({
        sellTxId: t.id,
        lotId: p.lotId,
        market: t.market,
        symbol: t.symbol,
        currency: t.currency,
        sellDate: t.tradeDate,
        openDate: p.openDate,
        units: str(p.units),
        proceedsCcy: str(proceedsCcy),
        proceedsTHB: str(proceedsTHB),
        costCcy: str(p.costCcy),
        costTHB: str(p.costTHB),
        gainCcy: str(proceedsCcy.minus(p.costCcy)),
        gainTHB: str(gainTHB),
        fxComponentTHB: str(fxComponent),
        priceComponentTHB: str(gainTHB.minus(fxComponent)),
        method,
      });
    });
    if (left.gt(0)) {
      warnings.push({ kind: 'OVERSELL', txId: t.id, market: t.market, symbol: t.symbol, units: str(left) });
      unmatched.push({
        txId: t.id,
        sellDate: t.tradeDate,
        market: t.market,
        symbol: t.symbol,
        units: str(left),
        proceedsCcy: str(netCcy.minus(givenCcy)),
        proceedsTHB: str(netTHB.minus(givenTHB)),
      });
    }
  };

  for (const t of chronological(input.transactions.filter((x) => !x.excludedReason))) {
    applySplitsUpTo(t.tradeDate);
    const b = bookOf(t);
    if (OPENS.has(t.type)) open(t, b);
    else if (CLOSES.has(t.type)) close(t, b);
    else {
      warnings.push({ kind: 'UNSUPPORTED_TYPE', txId: t.id, market: t.market, symbol: t.symbol, type: t.type });
      continue;
    }
    b.lastPrice = t.effectivePrice;
    b.lastTradeDate = t.tradeDate;
    const fx = fxOf(t);
    if (fx) b.lastFx = str(fx);
  }
  applySplitsUpTo('9999-12-31');

  // Write the remaining state back into the lot records.
  for (const m of lotsById.values()) {
    m.lot.unitsRemaining = str(m.units);
    m.lot.costRemainingCcy = str(m.costCcy);
    m.lot.costRemainingTHB = str(m.costTHB);
  }

  return { method, lots, matches, positions: positionsOf(books, method), splits, unmatched, warnings, dust };
}

function validateChoice(
  chosen: { lotId: string; units: DecStr }[],
  b: Book,
  t: Transaction,
  lotsById: Map<string, MutableLot>,
): string | null {
  let total = ZERO;
  const seen = new Set<string>();
  for (const c of chosen) {
    const m = lotsById.get(c.lotId);
    if (!m || m.lot.market !== b.market || m.lot.symbol !== b.symbol) return `unknown lot ${c.lotId}`;
    if (seen.has(c.lotId)) return `lot chosen twice ${c.lotId}`;
    seen.add(c.lotId);
    const u = new D(c.units);
    if (u.lte(0) || u.gt(m.units)) return `lot ${c.lotId} has ${str(m.units)} units`;
    total = total.plus(u);
  }
  return total.gt(t.units) ? 'more units than the sale' : null;
}

function positionsOf(books: Map<string, Book>, method: CostMethod): Position[] {
  const out: Position[] = [];
  for (const b of books.values()) {
    const units = method === 'AVERAGE' ? b.pool.units : unitsInLots(b);
    if (units.lte(0)) continue;
    const costCcy = method === 'AVERAGE' ? b.pool.costCcy : b.lots.reduce((s, l) => s.plus(l.costCcy), ZERO);
    const costTHB = method === 'AVERAGE' ? b.pool.costTHB : b.lots.reduce((s, l) => s.plus(l.costTHB), ZERO);
    out.push({
      market: b.market,
      symbol: b.symbol,
      currency: b.currency,
      instrument: b.instrument,
      units: str(units),
      costBasisCcy: str(costCcy),
      costBasisTHB: str(costTHB),
      avgCostCcy: str(costCcy.div(units)),
      firstBuy: b.firstBuy ?? b.lastTradeDate,
      lastBuy: b.lastBuy ?? b.lastTradeDate,
      buyCount: b.buyCount,
      lastPrice: b.lastPrice,
      lastTradeDate: b.lastTradeDate,
      lastFx: b.lastFx,
    });
  }
  return out.sort((a, b) => a.market.localeCompare(b.market) || a.symbol.localeCompare(b.symbol));
}
