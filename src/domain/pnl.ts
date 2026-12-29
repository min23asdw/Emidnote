import { D, type Dec, str } from '@/domain/decimal';
import type { DecStr, ISODate } from './types';
import type { Market, Position, RealizedMatch, Split } from './lots';

export interface RealizedTotals {
  proceedsCcy: DecStr;
  proceedsTHB: DecStr;
  costCcy: DecStr;
  costTHB: DecStr;
  gainCcy: DecStr;
  gainTHB: DecStr;
  fxComponentTHB: DecStr;
  priceComponentTHB: DecStr;
  matches: number;
}

const FIELDS = [
  'proceedsCcy',
  'proceedsTHB',
  'costCcy',
  'costTHB',
  'gainCcy',
  'gainTHB',
  'fxComponentTHB',
  'priceComponentTHB',
] as const;

function total(ms: readonly RealizedMatch[]): RealizedTotals {
  const acc = Object.fromEntries(FIELDS.map((f) => [f, new D(0)])) as Record<(typeof FIELDS)[number], Dec>;
  for (const m of ms) for (const f of FIELDS) acc[f] = acc[f].plus(m[f]);
  return {
    ...(Object.fromEntries(FIELDS.map((f) => [f, str(acc[f])])) as Omit<RealizedTotals, 'matches'>),
    matches: ms.length,
  };
}

function groupBy<K>(ms: readonly RealizedMatch[], key: (m: RealizedMatch) => K): Map<K, RealizedMatch[]> {
  const out = new Map<K, RealizedMatch[]>();
  for (const m of ms) {
    const k = key(m);
    const list = out.get(k);
    if (list) list.push(m);
    else out.set(k, [m]);
  }
  return out;
}

/** Realized P&L (spec §5.2) in total, per calendar year of the sale, and per position. */
export function realizedSummary(matches: readonly RealizedMatch[]): {
  total: RealizedTotals;
  byYear: { year: number; market: Market; totals: RealizedTotals }[];
  bySymbol: { market: Market; symbol: string; totals: RealizedTotals }[];
} {
  const byYear = [...groupBy(matches, (m) => `${m.sellDate.slice(0, 4)}|${m.market}`)].map(([k, ms]) => ({
    year: Number(k.slice(0, 4)),
    market: ms[0]!.market,
    totals: total(ms),
  }));
  const bySymbol = [...groupBy(matches, (m) => `${m.market}|${m.symbol}`)].map(([, ms]) => ({
    market: ms[0]!.market,
    symbol: ms[0]!.symbol,
    totals: total(ms),
  }));
  return {
    total: total(matches),
    byYear: byYear.sort((a, b) => a.year - b.year || a.market.localeCompare(b.market)),
    bySymbol: bySymbol.sort((a, b) => a.market.localeCompare(b.market) || a.symbol.localeCompare(b.symbol)),
  };
}

/** Where a price came from (spec §5.3) — always shown next to unrealized figures. */
export type PriceSource = 'MANUAL' | 'MARKET' | 'STATEMENT' | 'LAST_TRADE';

/**
 * Price maps are looked up by `<market>|<symbol>` first (so a Thai and an offshore ticker with the same symbol do
 * not share a price), then by plain symbol for sources that carry no market.
 */
export interface PriceInputs {
  /** 1. Prices the user typed, by symbol. */
  manual?: Readonly<Record<string, DecStr>>;
  /** 2. Market closes fetched on the Experimental page, by symbol (the caller passes only those newer than 3). */
  market?: Readonly<Record<string, { price: DecStr; asOf: ISODate }>>;
  /** 3. Month-end prices from the latest Dime monthly statement, by symbol. */
  statement?: Readonly<Record<string, { price: DecStr; asOf: ISODate }>>;
  /** USD→THB rate for valuing offshore holdings; defaults to the last own trade's implied rate. */
  fxNow?: DecStr;
}

export interface Unrealized {
  market: Market;
  symbol: string;
  units: DecStr;
  price: DecStr;
  priceSource: PriceSource;
  priceAsOf: ISODate;
  /** null when an offshore holding has no known FX: the THB fields are unknown, not 0. */
  fx: DecStr | null;
  fxSource: 'MANUAL' | 'LAST_TRADE' | 'THB';
  marketValueCcy: DecStr;
  marketValueTHB: DecStr | null;
  unrealizedCcy: DecStr;
  unrealizedTHB: DecStr | null;
}

/** Latest FX among all positions' last trades, as the default valuation rate. */
function latestFx(positions: readonly Position[]): DecStr | null {
  let best: Position | null = null;
  for (const p of positions) {
    if (p.lastFx && (!best || p.lastTradeDate > best.lastTradeDate)) best = p;
  }
  return best?.lastFx ?? null;
}

/**
 * Unrealized P&L without any network price (spec §5.3): manual price, else the statement's month-end price, else
 * the last own trade price. THB value uses `fxNow`, else the latest implied rate from the user's own trades.
 */
export function unrealized(
  positions: readonly Position[],
  prices: PriceInputs = {},
  splits: readonly Split[] = [],
): Unrealized[] {
  const fallbackFx = prices.fxNow ?? latestFx(positions);
  return positions.map((p) => {
    const pick = <T>(map: Readonly<Record<string, T>> | undefined): T | undefined =>
      map?.[`${p.market}|${p.symbol}`] ?? map?.[p.symbol];
    const manual = pick(prices.manual);
    const market = pick(prices.market);
    const statement = pick(prices.statement);
    // A close or statement price from before a split is quoted in old shares, while the units are today's.
    const inToday = (price: DecStr, asOf: ISODate): DecStr =>
      splits
        .filter((s) => s.market === p.market && s.symbol === p.symbol && s.date > asOf)
        .reduce((v, s) => v.div(s.ratio), new D(price))
        .toFixed();
    const [price, priceSource, priceAsOf]: [DecStr, PriceSource, ISODate] = manual
      ? [manual, 'MANUAL', '']
      : market
        ? [inToday(market.price, market.asOf), 'MARKET', market.asOf]
        : statement
          ? [inToday(statement.price, statement.asOf), 'STATEMENT', statement.asOf]
          : [p.lastPrice, 'LAST_TRADE', p.lastTradeDate];
    const thb = p.market === 'TH' || p.currency === 'THB';
    const fx: DecStr | null = thb ? '1' : (fallbackFx ?? null);
    const fxSource = thb ? 'THB' : prices.fxNow ? 'MANUAL' : 'LAST_TRADE';
    const value = new D(p.units).mul(price);
    const valueTHB = fx === null ? null : value.mul(fx);
    return {
      market: p.market,
      symbol: p.symbol,
      units: p.units,
      price,
      priceSource,
      priceAsOf,
      fx,
      fxSource,
      marketValueCcy: str(value),
      marketValueTHB: valueTHB && str(valueTHB),
      unrealizedCcy: str(value.minus(p.costBasisCcy)),
      unrealizedTHB: valueTHB && str(valueTHB.minus(p.costBasisTHB)),
    };
  });
}
