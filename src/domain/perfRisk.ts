import type { ISODate } from './types';
import { mondayOf, PERF_OTHER, type PerfResult } from './performance';
import type { TickerPath } from './perfAnalytics';

/**
 * Risk views on the weekly market prices (Experimental page): how the holdings move together, whether buys chase
 * rises or catch dips, and risk against return per ticker. Pure; plain numbers. Prices come split-adjusted from
 * `TickerPath.close` (USD), so a split never shows up as a return.
 */

const WEEKS_PER_YEAR = 52.18;
export const MIN_OVERLAP = 12;
export const MIN_RETURNS = 8;
/** A holding window shorter than this is too short to annualise. */
export const MIN_WINDOW_WEEKS = 26;
export const LOOKBACK_WEEKS = 4;
export const BIN = 0.05;
export const TOP_CORR = 10;

type Series = readonly (number | null)[];

const mean = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;

function stdev(xs: readonly number[]): number {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
}

const defined = (xs: Series) => xs.filter((x): x is number => x !== null);

/** Week-on-week returns of a price (level) series; null where either end is missing. */
export function weeklyReturns(level: Series): (number | null)[] {
  return level.map((c, i) => {
    const prev = level[i - 1];
    return i === 0 || !c || !prev ? null : c / prev - 1;
  });
}

/** Pearson correlation over the weeks both series have a return; null under `min` shared weeks or no variance. */
export function pearson(a: Series, b: Series, min = MIN_OVERLAP): number | null {
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i];
    const y = b[i];
    if (x !== null && x !== undefined && y !== null && y !== undefined) {
      xs.push(x);
      ys.push(y);
    }
  }
  if (xs.length < min) return null;
  const mx = mean(xs);
  const my = mean(ys);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  xs.forEach((x, i) => {
    sxy += (x - mx) * (ys[i]! - my);
    sxx += (x - mx) ** 2;
    syy += (ys[i]! - my) ** 2;
  });
  return sxx > 0 && syy > 0 ? Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy))) : null;
}

/**
 * Average share of portfolio value per named holding over every week the portfolio had value (0 in weeks it was not
 * held), so holdings that never overlap are not each read as the whole portfolio. Holdings never held and the OTHER
 * fold are left out.
 */
export function averageWeights(r: Pick<PerfResult, 'value' | 'stack'>): Record<string, number> {
  const live = r.value.flatMap((v, i) => (v > 0 ? [i] : []));
  if (!live.length) return {};
  const entries = r.stack
    .filter((s) => s.symbol !== PERF_OTHER && live.some((i) => (s.values[i] ?? 0) > 0))
    .map((s) => [
      s.symbol,
      live.reduce((sum, i) => sum + Math.max(0, s.values[i] ?? 0) / r.value[i]!, 0) / live.length,
    ]);
  return Object.fromEntries(entries) as Record<string, number>;
}

export interface CorrelationView {
  symbols: string[];
  /** Normalised weights of `symbols` (sum 1). */
  weights: number[];
  /** Pairwise correlation; null = fewer than MIN_OVERLAP shared weeks. Diagonal is 1. */
  matrix: (number | null)[][];
  /** 1 / Σw²: the count of equal-sized holdings with the same concentration. */
  invHhi: number | null;
  /** Diversification ratio squared, (Σwσ)² / wᵀΣw; null without enough data. */
  effectiveN: number | null;
}

/**
 * Effective N after correlation = (Σ wᵢσᵢ)² / (wᵀΣw), the squared diversification ratio: weighted volatilities over
 * portfolio volatility, squared. N uncorrelated holdings of equal weight and volatility give N; perfectly correlated
 * ones give 1 whatever their number. Pairs with no usable correlation count as uncorrelated (0).
 */
export function effectiveN(
  weights: readonly number[],
  sigmas: readonly number[],
  corr: readonly (readonly (number | null)[])[],
): number | null {
  const n = weights.length;
  if (n < 2) return null;
  let variance = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const c = i === j ? 1 : (corr[i]![j] ?? 0);
      variance += weights[i]! * weights[j]! * sigmas[i]! * sigmas[j]! * c;
    }
  }
  const weighted = weights.reduce((s, w, i) => s + w * sigmas[i]!, 0);
  return variance > 0 ? weighted ** 2 / variance : null;
}

/** The largest holdings (by average weight) with enough weekly returns, and how they co-move. */
export function correlationView(
  paths: readonly TickerPath[],
  weights: Readonly<Record<string, number>>,
  top = TOP_CORR,
): CorrelationView {
  const rets = new Map(paths.map((p) => [p.symbol, weeklyReturns(p.close)]));
  const picked = Object.entries(weights)
    .filter(([s]) => defined(rets.get(s) ?? []).length >= MIN_RETURNS)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, top);
  const symbols = picked.map(([s]) => s);
  const total = picked.reduce((s, [, w]) => s + w, 0);
  const w = picked.map(([, x]) => (total > 0 ? x / total : 0));
  const matrix = symbols.map((a, i) => symbols.map((b, j) => (i === j ? 1 : pearson(rets.get(a)!, rets.get(b)!))));
  const sigmas = symbols.map((s) => stdev(defined(rets.get(s)!)));
  return {
    symbols,
    weights: w,
    matrix,
    invHhi: symbols.length >= 2 && total > 0 ? 1 / w.reduce((s, x) => s + x * x, 0) : null,
    effectiveN: effectiveN(w, sigmas, matrix),
  };
}

export interface ChaseBuy {
  symbol: string;
  date: ISODate;
  amountTHB: number;
  /** Price return over the LOOKBACK_WEEKS weeks up to the buy week. */
  ret: number;
}

export interface ChaseView {
  buys: ChaseBuy[];
  /** Counts per BIN-wide bucket; the first and last catch everything beyond the edge. */
  bins: { from: number; to: number; count: number }[];
  median: number | null;
  /** Share of buys made after a rise (ret > 0). */
  shareUp: number | null;
}

const edgeAt = (x: number) => Math.round(x * 1e9) / 1e9 + 0;

function median(xs: readonly number[]): number | null {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  if (s.length === 0) return null;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Histogram of each buy's price return over the 4 weeks before it. Counts buys, not money. */
export function chaseView(paths: readonly TickerPath[], weeks: readonly ISODate[], edge = 0.3): ChaseView {
  const index = new Map(weeks.map((w, i) => [w, i]));
  const buys: ChaseBuy[] = [];
  for (const p of paths) {
    for (const t of p.trades) {
      const i = index.get(mondayOf(t.date));
      // The buy week's own close comes after the buy: measure the LOOKBACK_WEEKS full weeks before it.
      if (t.type !== 'BUY' || i === undefined || i <= LOOKBACK_WEEKS) continue;
      const a = p.close[i - 1 - LOOKBACK_WEEKS];
      const b = p.close[i - 1];
      if (a && b) buys.push({ symbol: p.symbol, date: t.date, amountTHB: t.amountTHB, ret: b / a - 1 });
    }
  }
  const count = Math.round((2 * edge) / BIN);
  const bins = Array.from({ length: count }, (_, k) => ({
    // Rounded so the edge at 0 is exactly 0 (the bin's side, fall or rise, is read from its sign).
    from: edgeAt(-edge + k * BIN),
    to: edgeAt(-edge + (k + 1) * BIN),
    count: 0,
  }));
  for (const b of buys) {
    const k = Math.min(count - 1, Math.max(0, Math.floor((b.ret + edge) / BIN + 1e-9)));
    bins[k]!.count++;
  }
  return {
    buys,
    bins,
    median: median(buys.map((b) => b.ret)),
    shareUp: buys.length ? buys.filter((b) => b.ret > 0).length / buys.length : null,
  };
}

export interface RiskReturnPoint {
  symbol: string;
  /** Annualised volatility of weekly returns. */
  vol: number;
  /** Price return over the window, annualised. */
  ret: number;
  /** Average portfolio weight (0 when unknown). */
  weight: number;
  weeks: number;
  kind: 'ticker' | 'portfolio' | 'bench';
}

/**
 * Volatility and annualised return of a price/value level series between week `from` and `to`. Needs
 * MIN_RETURNS returns and MIN_WINDOW_WEEKS weeks: shorter windows only magnify noise.
 */
export function riskReturnOf(
  level: Series,
  from: number,
  to: number,
): { vol: number; ret: number; weeks: number } | null {
  const a = level[from];
  const b = level[to];
  const weeks = to - from;
  if (!a || !b || weeks < MIN_WINDOW_WEEKS) return null;
  const rets = defined(weeklyReturns(level.slice(from, to + 1)));
  if (rets.length < MIN_RETURNS) return null;
  return { vol: stdev(rets) * Math.sqrt(WEEKS_PER_YEAR), ret: (b / a) ** (WEEKS_PER_YEAR / weeks) - 1, weeks };
}

const weekIndexes = (dates: readonly ISODate[], index: ReadonlyMap<ISODate, number>) =>
  dates.map((d) => index.get(mondayOf(d))).filter((i): i is number => i !== undefined);

/**
 * Per traded ticker: window = first buy week to now if still held (units left after its trades, so a holding folded
 * into OTHER counts too) or if it never sold, else to its last sale. Plus the portfolio and QQQ over the whole period, same maths, as reference points.
 * Everything is in THB: a ticker's USD close × the week's rate, as the portfolio and QQQ series are.
 */
export function riskReturnView(
  paths: readonly TickerPath[],
  r: Pick<PerfResult, 'weeks' | 'twr' | 'benchmarks' | 'fx'>,
  weights: Readonly<Record<string, number>>,
): RiskReturnPoint[] {
  const last = r.weeks.length - 1;
  const index = new Map(r.weeks.map((w, i) => [w, i]));
  const out: RiskReturnPoint[] = [];
  for (const p of paths) {
    const buys = weekIndexes(
      p.trades.filter((t) => t.type === 'BUY').map((t) => t.date),
      index,
    );
    const sells = weekIndexes(
      p.trades.filter((t) => t.type === 'SEL').map((t) => t.date),
      index,
    );
    if (!buys.length) continue;
    const end = p.heldNow || !sells.length ? last : Math.max(...sells);
    const thb = p.close.map((c, i) => (c !== null && (r.fx[i] ?? 0) > 0 ? c * r.fx[i]! : null));
    const m = riskReturnOf(thb, Math.min(...buys), end);
    if (m) out.push({ symbol: p.symbol, ...m, weight: weights[p.symbol] ?? 0, kind: 'ticker' });
  }
  const ref = (symbol: string, cumulative: Series, kind: 'portfolio' | 'bench') => {
    const level = cumulative.map((c) => (c === null ? null : 1 + c));
    const first = level.findIndex((x) => x !== null);
    const m = first < 0 ? null : riskReturnOf(level, first, last);
    if (m) out.push({ symbol, ...m, weight: 0, kind });
  };
  ref('PORTFOLIO', r.twr, 'portfolio');
  const qqq = r.benchmarks.find((b) => b.symbol === 'QQQ');
  if (qqq) ref('QQQ', qqq.twr, 'bench');
  return out;
}
