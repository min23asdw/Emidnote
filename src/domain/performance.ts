import type { ISODate } from './types';

/**
 * Weekly portfolio performance against benchmarks (Experimental network page). Prices are weekly closes as of each
 * week's Monday (Twelve Data `interval=1week`), not adjusted for splits: units carry the splits instead, exactly as
 * the cost ledger applies them, so units × raw price is the value held that week. Charting maths in plain numbers.
 */

export interface PerfTrade {
  date: ISODate;
  symbol: string;
  /** The exchange the note names (Dime's MIC), when it has one. */
  mic?: string;
  /** IN / OUT move units without money (reward shares, exchanges, option expiry). */
  type: 'BUY' | 'SEL' | 'IN' | 'OUT';
  units: number;
  /** Money in (BUY, positive) or out (SEL, net proceeds), in THB; null when the document had no THB. */
  flowTHB: number | null;
  /** The same in USD (used with the week's rate when THB is missing). */
  flowUSD: number;
  /** effectivePrice of this trade, USD per unit: the fallback price when there is no market series. */
  price: number;
}

export interface PerfSplit {
  symbol: string;
  date: ISODate;
  ratio: number;
}

/** Weekly closes keyed by Monday. */
export type WeeklySeries = ReadonlyMap<ISODate, number>;

export interface PerfInput {
  trades: readonly PerfTrade[];
  splits: readonly PerfSplit[];
  /** Market closes per symbol (USD). Symbols missing here are valued at their last own trade price. */
  prices: ReadonlyMap<string, WeeklySeries>;
  /** USD→THB per week; missing weeks use the latest rate implied by the user's own trades. */
  fx: WeeklySeries | null;
  benchmarks: ReadonlyMap<string, WeeklySeries>;
  /** Last week shown (the current week's Monday). */
  until: ISODate;
  /** How many held tickers the stacked chart shows by name (the rest is folded into OTHER). */
  top?: number;
}

export interface BenchmarkPerf {
  symbol: string;
  /** Cumulative price return in THB from the first week (fraction). */
  twr: (number | null)[];
  /** Value of the shadow portfolio: the same THB flows put into / taken out of this benchmark. */
  shadow: (number | null)[];
}

export interface PerfResult {
  weeks: ISODate[];
  value: number[];
  invested: number[];
  twr: number[];
  benchmarks: BenchmarkPerf[];
  stack: { symbol: string; values: number[] }[];
  /** Held at some point but without a market series: valued at own trade prices. */
  ownPriceOnly: string[];
  /** The portfolio's own return each week (0 the first week): what `twr` chains. */
  weekReturns: number[];
  /** USD→THB used each week. */
  fx: number[];
  /** Market closes per traded symbol, aligned to `weeks` (null before its series starts). */
  market: Record<string, (number | null)[]>;
  /** Net THB put into each symbol over the whole period (buys − sale proceeds). */
  netFlow: Record<string, number>;
  /**
   * Per symbol, aligned to `weeks`: value held that week + money taken out − money put in so far (THB). Its last week
   * is the ticker's whole gain at market prices. Every symbol still held, plus the `top` with the largest gain or
   * loss now.
   */
  gainBySymbol: Record<string, number[]>;
  /** Symbols still held at the last week, A–Z. */
  heldNow: string[];
  /** Weekly concentration over every held ticker (not the folded stack); null weights in weeks with nothing held. */
  concentration: WeeklyConcentration;
}

export interface WeeklyConcentration {
  /** Largest holding ÷ portfolio value. */
  top1: (number | null)[];
  /** The five largest ÷ portfolio value. */
  top5: (number | null)[];
  /** The largest holding's symbol. */
  leader: (string | null)[];
  /** Tickers held that week. */
  count: number[];
}

/** Weight of the largest one and five holdings each week, from the value of every ticker held. */
export function weeklyConcentration(
  perSymbol: ReadonlyMap<string, readonly number[]>,
  weeks: number,
): WeeklyConcentration {
  const out: WeeklyConcentration = { top1: [], top5: [], leader: [], count: [] };
  for (let i = 0; i < weeks; i++) {
    const held = [...perSymbol]
      .map(([symbol, v]) => [symbol, v[i] ?? 0] as const)
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const total = held.reduce((s, [, v]) => s + v, 0);
    out.count.push(held.length);
    if (total <= 0) {
      out.top1.push(null);
      out.top5.push(null);
      out.leader.push(null);
      continue;
    }
    out.top1.push(held[0]![1] / total);
    out.top5.push(held.slice(0, 5).reduce((s, [, v]) => s + v, 0) / total);
    out.leader.push(held[0]![0]);
  }
  return out;
}

export const PERF_OTHER = '__other__';
const DAY = 86_400_000;

/** Monday (UTC) of the week holding `date`. */
export function mondayOf(date: ISODate): ISODate {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

function weeksBetween(first: ISODate, last: ISODate): ISODate[] {
  const out: ISODate[] = [];
  for (let t = Date.parse(`${mondayOf(first)}T00:00:00Z`); t <= Date.parse(`${last}T00:00:00Z`); t += 7 * DAY) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

/** The series' close for each week, carried forward over weeks it lacks (holidays, gaps); null before it starts. */
function align(series: WeeklySeries | undefined, weeks: readonly ISODate[]): (number | null)[] {
  let last: number | null = null;
  return weeks.map((w) => {
    const v = series?.get(w);
    if (v !== undefined && Number.isFinite(v) && v > 0) last = v;
    return last;
  });
}

/**
 * One week's return. Money in is taken to arrive mid-week (Modified Dietz), or at the start when nothing was held,
 * so a large buy on a small portfolio doesn't inflate it. Money out is taken at the week's end: selling most of the
 * portfolio would otherwise shrink the Dietz base towards zero (start 100, sell all for 150 → +200%).
 */
function weekReturn(start: number, end: number, flow: number): number {
  if (flow < 0) return start > 1e-9 ? (end - flow) / start - 1 : 0;
  const base = start > 1e-9 ? start + 0.5 * flow : flow;
  return base > 1e-9 ? (end - start - flow) / base : 0;
}

export function weeklyPerformance(input: PerfInput): PerfResult | null {
  const trades = [...input.trades].sort((a, b) => a.date.localeCompare(b.date));
  if (!trades.length) return null;
  const weeks = weeksBetween(trades[0]!.date, input.until);
  const index = new Map(weeks.map((w, i) => [w, i]));
  const byWeek = weeks.map(() => [] as PerfTrade[]);
  for (const t of trades) byWeek[index.get(mondayOf(t.date)) ?? weeks.length - 1]!.push(t);
  const splitsByWeek = weeks.map(() => [] as PerfSplit[]);
  for (const s of input.splits) {
    const i = index.get(mondayOf(s.date));
    if (i !== undefined) splitsByWeek[i]!.push(s);
  }

  const symbols = [...new Set(trades.map((t) => t.symbol))];
  const market = new Map(symbols.map((s) => [s, align(input.prices.get(s), weeks)]));
  const fxMarket = align(input.fx ?? undefined, weeks);

  const units = new Map<string, number>();
  const ownPrice = new Map<string, number>();
  let ownFx: number | null = null;
  const perSymbol = new Map(symbols.map((s) => [s, weeks.map(() => 0)]));
  const gain = new Map(symbols.map((s) => [s, weeks.map(() => 0)]));
  const value: number[] = [];
  const invested: number[] = [];
  const twr: number[] = [];
  const flows: number[] = [];
  const fxs: number[] = [];
  const weekReturns: number[] = [];
  const netFlow: Record<string, number> = {};
  const ownPriceOnly = new Set<string>();
  let cumInvested = 0;
  let growth = 1;

  weeks.forEach((_, i) => {
    // A split applies to the units held on its day: trades earlier in the same week come first.
    const splits = [...splitsByWeek[i]!].sort((a, b) => a.date.localeCompare(b.date));
    const split = (before: ISODate | null) => {
      while (splits.length && (before === null || splits[0]!.date <= before)) {
        const s = splits.shift()!;
        units.set(s.symbol, (units.get(s.symbol) ?? 0) * s.ratio);
      }
    };
    let flow = 0;
    for (const t of byWeek[i]!) {
      split(t.date);
      if (t.flowTHB !== null && t.flowUSD !== 0) ownFx = Math.abs(t.flowTHB / t.flowUSD);
      if (t.price > 0) ownPrice.set(t.symbol, t.price);
      const sign = t.type === 'SEL' || t.type === 'OUT' ? -1 : 1;
      units.set(t.symbol, Math.max(0, (units.get(t.symbol) ?? 0) + sign * t.units));
      if (t.type === 'BUY' || t.type === 'SEL') {
        const thb = t.flowTHB ?? t.flowUSD * (fxMarket[i] ?? ownFx ?? 0);
        flow += sign * Math.abs(thb);
        netFlow[t.symbol] = (netFlow[t.symbol] ?? 0) + sign * Math.abs(thb);
      }
    }
    split(null);
    const fx = fxMarket[i] ?? ownFx ?? 0;
    let total = 0;
    for (const s of symbols) {
      const u = units.get(s) ?? 0;
      gain.get(s)![i] = -(netFlow[s] ?? 0);
      if (u <= 0) continue;
      const p = market.get(s)![i] ?? ownPrice.get(s) ?? 0;
      if (market.get(s)![i] === null) ownPriceOnly.add(s);
      const v = u * p * fx;
      perSymbol.get(s)![i] = v;
      gain.get(s)![i] = v - (netFlow[s] ?? 0);
      total += v;
    }
    cumInvested += flow;
    const r = i > 0 ? weekReturn(value[i - 1]!, total, flow) : 0;
    growth *= 1 + r;
    weekReturns.push(r);
    value.push(total);
    invested.push(cumInvested);
    twr.push(growth - 1);
    flows.push(flow);
    fxs.push(fx);
  });

  const benchmarks = [...input.benchmarks].map(([symbol, series]) => {
    const px = align(series, weeks);
    const start = px.findIndex((p, i) => p !== null && fxs[i]! > 0);
    let shadowUnits = 0;
    return {
      symbol,
      twr: px.map((p, i) =>
        p === null || start < 0 || i < start ? null : (p * fxs[i]!) / (px[start]! * fxs[start]!) - 1,
      ),
      shadow: px.map((p, i) => {
        if (p === null || fxs[i]! <= 0) return null;
        shadowUnits = Math.max(0, shadowUnits + flows[i]! / (p * fxs[i]!));
        return shadowUnits * p * fxs[i]!;
      }),
    };
  });

  const top = input.top ?? 8;
  const last = weeks.length - 1;
  const named = symbols
    .filter((s) => (units.get(s) ?? 0) > 0)
    .sort((a, b) => perSymbol.get(b)![last]! - perSymbol.get(a)![last]!)
    .slice(0, top);
  const rest = symbols.filter((s) => !named.includes(s));
  const other = weeks.map((_, i) => rest.reduce((t, s) => t + perSymbol.get(s)![i]!, 0));
  const heldNow = symbols.filter((s) => (units.get(s) ?? 0) > 0).sort();
  // Only the tickers the gain chart can draw (every one still held, plus the largest gains and losses): one array per
  // symbol traded would double the result for nothing.
  const biggest = [...gain]
    .sort((a, b) => Math.abs(b[1][last]!) - Math.abs(a[1][last]!) || a[0].localeCompare(b[0]))
    .slice(0, top)
    .map(([s]) => s);
  const gainBySymbol = Object.fromEntries(
    [...new Set([...biggest, ...heldNow])].map((s) => [s, gain.get(s)!] as const),
  );
  const stack = [
    ...named.map((symbol) => ({ symbol, values: perSymbol.get(symbol)! })),
    ...(other.some((v) => v > 0) ? [{ symbol: PERF_OTHER, values: other }] : []),
  ];

  return {
    weeks,
    value,
    invested,
    twr,
    benchmarks,
    stack,
    ownPriceOnly: [...ownPriceOnly].sort(),
    weekReturns,
    fx: fxs,
    market: Object.fromEntries(market),
    netFlow,
    gainBySymbol,
    heldNow,
    concentration: weeklyConcentration(perSymbol, weeks.length),
  };
}
