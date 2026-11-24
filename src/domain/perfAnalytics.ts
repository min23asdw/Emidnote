import { monthlyFlows, sellOutcomes, type MonthlyFlows, type SellOutcome } from './perfFlows';
import type { ISODate } from './types';
import { mondayOf, type PerfResult, type PerfSplit, type PerfTrade, type WeeklyConcentration } from './performance';
import { fxSplit, monthlyGrid, portfolioXirr, type FxSplit, type MonthlyGrid } from './perfExtras';

/**
 * What the weekly series say beyond the three main charts (Experimental network page): risk and return figures,
 * calendar-year returns, drawdowns, each ticker's price path with the user's own trades on it, what each ticker
 * contributed at market prices, what sold shares would be worth today, how buys did in the following quarter, and
 * how the portfolio moves with the Nasdaq-100. Pure; plain numbers (charting).
 */

const WEEKS_PER_YEAR = 52.18;
/** "The following quarter" for buy timing. */
export const TIMING_WEEKS = 13;
const DAY = 86_400_000;

export interface RiskFigures {
  /** 'PORTFOLIO' or the benchmark symbol. */
  symbol: string;
  twr: number;
  cagr: number | null;
  maxDrawdown: number;
  maxDrawdownWeek: ISODate | null;
  volatility: number | null;
  /** Against QQQ; null for QQQ itself or when there is too little data. */
  beta: number | null;
}

export interface TickerPath {
  symbol: string;
  /** Weekly close in today's share terms (divided by later splits), USD; null before the series starts. */
  close: (number | null)[];
  trades: { date: ISODate; type: 'BUY' | 'SEL'; price: number; amountTHB: number }[];
  /** Units still held after every trade (IN / OUT included), in today's share terms. */
  heldNow: boolean;
  /**
   * Average cost per share at each week's end (USD, today's share terms); null while nothing is held. Buys and units
   * moved in add their cost; a sale or move out takes its share of the cost away, so it leaves the average as it was.
   */
  avgCost: (number | null)[];
}

/** Per ticker traded: THB put in, THB taken out, and what is still held is worth now. */
export interface CapitalRow {
  symbol: string;
  bought: number;
  proceeds: number;
  valueNow: number;
}

export interface TimingPoint {
  date: ISODate;
  symbol: string;
  amountTHB: number;
  /** Price return of the ticker over the next TIMING_WEEKS weeks (USD, split-adjusted). */
  ret: number;
  /** QQQ over the same weeks. */
  bench: number;
}

export interface PerfAnalytics {
  risk: RiskFigures[];
  drawdown: { symbol: string; values: (number | null)[] }[];
  yearly: { years: number[]; series: { symbol: string; values: (number | null)[] }[] };
  paths: TickerPath[];
  /** Gain per ticker in THB at market prices: value now + money taken out − money put in. */
  contribution: { symbol: string; gain: number }[];
  /** Per ticker sold: what the shares sold would be worth now vs what the sales brought in (THB). */
  hindsight: { symbol: string; proceeds: number; worthNow: number }[];
  timing: TimingPoint[];
  /** Weekly returns: [QQQ, portfolio] pairs, and the fitted line. */
  beta: { points: [number, number][]; beta: number | null; alpha: number | null; r2: number | null };
  /** Month × year grid of the portfolio's return. */
  monthly: MonthlyGrid;
  /** Yearly THB return split into USD price move and FX move. */
  fxSplit: FxSplit;
  fxSplitQuarter: FxSplit;
  /** Money-weighted annual return (THB); null under a year of history. */
  xirr: number | null;
  /** Weekly weight of the largest holding and the top five. */
  concentration: WeeklyConcentration;
  /** Money in vs out per ticker, largest buys first (tickers held without a market price left out). */
  capital: CapitalRow[];
  /** THB bought and sold per calendar month, with the month-end value. */
  flows: MonthlyFlows;
  /** One outcome per sale (FIFO lots, today's share terms), oldest first. */
  sales: SellOutcome[];
}

export interface AnalyticsInput {
  trades: readonly PerfTrade[];
  splits: readonly PerfSplit[];
  result: PerfResult;
}

const mean = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;

function regression(points: readonly [number, number][]): { beta: number; alpha: number; r2: number } | null {
  if (points.length < 8) return null;
  const mx = mean(points.map((p) => p[0]));
  const my = mean(points.map((p) => p[1]));
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const [x, y] of points) {
    sxx += (x - mx) ** 2;
    sxy += (x - mx) * (y - my);
    syy += (y - my) ** 2;
  }
  if (sxx <= 0 || syy <= 0) return null;
  const beta = sxy / sxx;
  return { beta, alpha: my - beta * mx, r2: (sxy * sxy) / (sxx * syy) };
}

/** Week-on-week returns of a cumulative-return series (null where either end is missing). */
function returnsOf(cumulative: readonly (number | null)[]): (number | null)[] {
  return cumulative.map((c, i) => {
    const prev = cumulative[i - 1];
    return i === 0 || c === null || prev === null || prev === undefined ? null : (1 + c) / (1 + prev) - 1;
  });
}

function drawdownOf(cumulative: readonly (number | null)[]): (number | null)[] {
  let peak = -Infinity;
  return cumulative.map((c) => {
    if (c === null) return null;
    peak = Math.max(peak, 1 + c);
    return (1 + c) / peak - 1;
  });
}

function riskOf(
  symbol: string,
  weeks: readonly ISODate[],
  cumulative: readonly (number | null)[],
  qqqReturns: readonly (number | null)[] | null,
): RiskFigures {
  const idx = cumulative.map((c, i) => [c, i] as const).filter(([c]) => c !== null) as [number, number][];
  const first = idx[0];
  const last = idx.at(-1);
  const twr = last ? (1 + last[0]) / (1 + first![0]) - 1 : 0;
  const years = first && last ? (last[1] - first[1]) / WEEKS_PER_YEAR : 0;
  const dd = drawdownOf(cumulative);
  let worst = 0;
  let worstAt: ISODate | null = null;
  dd.forEach((d, i) => {
    if (d !== null && d < worst) {
      worst = d;
      worstAt = weeks[i]!;
    }
  });
  const rets = returnsOf(cumulative);
  const valid = rets.filter((r): r is number => r !== null);
  const vol =
    valid.length >= 8
      ? Math.sqrt(valid.reduce((s, r) => s + (r - mean(valid)) ** 2, 0) / (valid.length - 1)) *
        Math.sqrt(WEEKS_PER_YEAR)
      : null;
  const pairs = qqqReturns
    ? (rets.map((r, i) => [qqqReturns[i], r]).filter(([q, r]) => q !== null && r !== null) as [number, number][])
    : [];
  return {
    symbol,
    twr,
    // An annual rate over less than a year mostly magnifies noise.
    cagr: years >= 1 ? (1 + twr) ** (1 / years) - 1 : null,
    maxDrawdown: worst,
    maxDrawdownWeek: worstAt,
    volatility: vol,
    beta: qqqReturns ? (regression(pairs)?.beta ?? null) : null,
  };
}

function yearly(weeks: readonly ISODate[], series: { symbol: string; cumulative: readonly (number | null)[] }[]) {
  const years = [...new Set(weeks.map((w) => Number(w.slice(0, 4))))];
  return {
    years,
    series: series.map(({ symbol, cumulative }) => ({
      symbol,
      values: years.map((y) => {
        // From the last week of the year before (or the first week there is) to the last week of this year.
        const inYear = weeks.map((w, i) => [w, i] as const).filter(([w]) => w.startsWith(String(y)));
        const end = cumulative[inYear.at(-1)![1]];
        const startIdx = inYear[0]![1] - 1;
        const start = startIdx >= 0 ? cumulative[startIdx] : cumulative[inYear[0]![1]];
        return end === null || end === undefined || start === null || start === undefined
          ? null
          : (1 + end) / (1 + start) - 1;
      }),
    })),
  };
}

/** Product of the split ratios of `symbol` dated after `date`: turns old shares and prices into today's terms. */
function laterSplits(splits: readonly PerfSplit[], symbol: string, date: ISODate): number {
  return splits.filter((s) => s.symbol === symbol && s.date > date).reduce((f, s) => f * s.ratio, 1);
}

/** Below this many units (today's terms) a position counts as closed: rounding dust from splits and fractions. */
const UNIT_DUST = 1e-6;

function heldNowOf(trades: readonly PerfTrade[], splits: readonly PerfSplit[], symbol: string): boolean {
  const units = trades
    .filter((t) => t.symbol === symbol)
    .reduce(
      (u, t) => u + (t.type === 'BUY' || t.type === 'IN' ? 1 : -1) * t.units * laterSplits(splits, symbol, t.date),
      0,
    );
  return units > UNIT_DUST;
}

/** Average cost per share week by week (see `TickerPath.avgCost`). */
function avgCostOf(
  ownTrades: readonly PerfTrade[],
  splits: readonly PerfSplit[],
  symbol: string,
  weeks: readonly ISODate[],
): (number | null)[] {
  const own = [...ownTrades].sort((a, b) => a.date.localeCompare(b.date));
  const mondays = own.map((t) => mondayOf(t.date));
  let next = 0;
  let units = 0;
  let cost = 0;
  return weeks.map((w) => {
    for (; next < own.length && mondays[next]! <= w; next++) {
      const t = own[next]!;
      const u = t.units * laterSplits(splits, symbol, t.date);
      if (t.type === 'BUY' || t.type === 'IN') {
        units += u;
        cost += t.units * Math.max(0, t.price);
      } else if (units > 0) {
        const left = Math.max(0, units - u);
        cost *= left / units;
        units = left;
      }
      if (units <= UNIT_DUST) {
        units = 0;
        cost = 0;
      }
    }
    return units > 0 ? cost / units : null;
  });
}

const fridayOf = (monday: ISODate) => new Date(Date.parse(`${monday}T00:00:00Z`) + 4 * DAY).toISOString().slice(0, 10);

export function perfAnalytics({ trades, splits, result: r }: AnalyticsInput): PerfAnalytics {
  const qqq = r.benchmarks.find((b) => b.symbol === 'QQQ') ?? null;
  const qqqReturns = qqq ? returnsOf(qqq.twr) : null;
  const all = [
    { symbol: 'PORTFOLIO', cumulative: r.twr as (number | null)[] },
    ...r.benchmarks.map((b) => ({ symbol: b.symbol, cumulative: b.twr })),
  ];

  const risk = all.map((s) => riskOf(s.symbol, r.weeks, s.cumulative, s.symbol === 'QQQ' ? null : qqqReturns));

  const index = new Map(r.weeks.map((w, i) => [w, i]));
  const weekOf = (date: ISODate) => index.get(mondayOf(date));

  const fxAt = (i: number) => r.fx[i] ?? 0;
  const last = r.weeks.length - 1;

  const symbols = [...new Set(trades.map((t) => t.symbol))];
  // Grouped once: per-symbol filters over every trade cost symbols × trades on the main thread.
  const bySymbol = new Map<string, PerfTrade[]>(symbols.map((s) => [s, []]));
  for (const t of trades) bySymbol.get(t.symbol)!.push(t);
  const paths: TickerPath[] = symbols
    .filter((s) => r.market[s]?.some((c) => c !== null))
    .map((symbol) => ({
      symbol,
      close: r.market[symbol]!.map((c, i) =>
        c === null ? null : c / laterSplits(splits, symbol, fridayOf(r.weeks[i]!)),
      ),
      trades: trades
        .filter((t) => t.symbol === symbol && (t.type === 'BUY' || t.type === 'SEL'))
        .map((t) => ({
          date: t.date,
          type: t.type as 'BUY' | 'SEL',
          price: t.price / laterSplits(splits, symbol, t.date),
          amountTHB: Math.abs(t.flowTHB ?? t.flowUSD * fxAt(weekOf(t.date) ?? last)),
        })),
      heldNow: heldNowOf(trades, splits, symbol),
      avgCost: avgCostOf(bySymbol.get(symbol)!, splits, symbol, r.weeks),
    }))
    .sort((a, b) => b.trades.length - a.trades.length || a.symbol.localeCompare(b.symbol));

  const valueNow = new Map(r.stack.map((s) => [s.symbol, s.values[last] ?? 0]));
  /** THB value held now; null when it is held but has no market price (its gain can't be told). */
  const perSymbolNow = (s: string): number | null => {
    // The stack folds small and sold tickers into OTHER: value them directly instead.
    if (valueNow.has(s)) return valueNow.get(s)!;
    const units = trades
      .filter((t) => t.symbol === s)
      .reduce(
        (u, t) => u + (t.type === 'SEL' || t.type === 'OUT' ? -1 : 1) * t.units * laterSplits(splits, s, t.date),
        0,
      );
    if (units <= 1e-9) return 0;
    const close = r.market[s]?.[last];
    return close ? units * close * fxAt(last) : null;
  };
  const contribution = Object.entries(r.netFlow)
    .flatMap(([symbol, net]) => {
      const now = perSymbolNow(symbol);
      return now === null ? [] : [{ symbol, gain: now - net }];
    })
    .sort((a, b) => b.gain - a.gain);

  const thbOf = (t: PerfTrade) => Math.abs(t.flowTHB ?? t.flowUSD * fxAt(weekOf(t.date) ?? last));
  const capital: CapitalRow[] = symbols
    .flatMap((symbol) => {
      const own = bySymbol.get(symbol)!;
      const bought = own.filter((t) => t.type === 'BUY').reduce((s, t) => s + thbOf(t), 0);
      const valueNow = perSymbolNow(symbol);
      if (bought <= 0 || valueNow === null) return [];
      const proceeds = own.filter((t) => t.type === 'SEL').reduce((s, t) => s + thbOf(t), 0);
      return [{ symbol, bought, proceeds, valueNow }];
    })
    .sort((a, b) => b.bought - a.bought || a.symbol.localeCompare(b.symbol));

  const hindsight = symbols
    .map((symbol) => {
      const sales = trades.filter((t) => t.symbol === symbol && t.type === 'SEL');
      const close = r.market[symbol]?.[last];
      if (!sales.length || !close) return null;
      const proceeds = sales.reduce((s, t) => s + Math.abs(t.flowTHB ?? t.flowUSD * fxAt(weekOf(t.date) ?? last)), 0);
      const shares = sales.reduce((s, t) => s + t.units * laterSplits(splits, symbol, t.date), 0);
      return { symbol, proceeds, worthNow: shares * close * fxAt(last) };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => b.worthNow - b.proceeds - (a.worthNow - a.proceeds));

  const timing: TimingPoint[] = [];
  for (const t of trades) {
    if (t.type !== 'BUY') continue;
    const i = weekOf(t.date);
    const series = r.market[t.symbol];
    if (i === undefined || !series || i + TIMING_WEEKS > last) continue;
    const a = series[i];
    const b = series[i + TIMING_WEEKS];
    if (!a || !b) continue;
    const split =
      laterSplits(splits, t.symbol, fridayOf(r.weeks[i]!)) /
      laterSplits(splits, t.symbol, fridayOf(r.weeks[i + TIMING_WEEKS]!));
    const qa = qqq ? qqq.twr[i] : null;
    const qb = qqq ? qqq.twr[i + TIMING_WEEKS] : null;
    const fxMove = fxAt(i) > 0 ? fxAt(i + TIMING_WEEKS) / fxAt(i) : 1;
    timing.push({
      date: t.date,
      symbol: t.symbol,
      amountTHB: Math.abs(t.flowTHB ?? t.flowUSD * fxAt(i)),
      ret: (b * split) / a - 1,
      // QQQ's series here is in THB; take the currency back out so both are USD price returns.
      bench: qa !== null && qb !== null && qa !== undefined && qb !== undefined ? (1 + qb) / (1 + qa) / fxMove - 1 : 0,
    });
  }

  const points = (qqqReturns ?? [])
    .map((q, i) => [q, i > 0 && r.value[i - 1]! > 0 ? r.weekReturns[i]! : null] as const)
    .filter(([q, p]) => q !== null && p !== null) as [number, number][];
  const fit = regression(points);

  return {
    risk,
    drawdown: all.map((s) => ({ symbol: s.symbol, values: drawdownOf(s.cumulative) })),
    yearly: yearly(r.weeks, all),
    paths,
    contribution,
    hindsight,
    timing,
    beta: { points, beta: fit?.beta ?? null, alpha: fit?.alpha ?? null, r2: fit?.r2 ?? null },
    monthly: monthlyGrid(r),
    fxSplit: fxSplit(r),
    fxSplitQuarter: fxSplit(r, 'quarter'),
    xirr: portfolioXirr(trades, r),
    concentration: r.concentration,
    capital,
    flows: monthlyFlows(trades, r),
    sales: sellOutcomes(trades, splits, r),
  };
}
