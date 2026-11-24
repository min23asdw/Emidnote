import { mondayOf, weeklyPerformance, type PerfResult, type PerfSplit, type PerfTrade } from '@/domain/performance';
import { perfAnalytics, type PerfAnalytics } from '@/domain/perfAnalytics';
import type { ISODate } from '@/domain/types';
import type { WeeklyRows } from './twelveData';

// The pure part of the Experimental page's draw, kept free of the fetch/store modules so the worker can import it.

/** Benchmarks: Nasdaq-100, S&P 500 and gold (GLD tracks the gold price in USD). */
export const BENCHMARKS = ['QQQ', 'SPY', 'GLD'] as const;
export const FX_SYMBOL = 'USD/THB';

export interface PerfLedger {
  trades: PerfTrade[];
  splits: PerfSplit[];
}

export interface PerfOutput {
  result: PerfResult | null;
  analytics: PerfAnalytics | null;
}

/** What the worker is sent: plain arrays only, so it is structured-cloneable and carries no unused series. */
export interface PerfRequest {
  trades: PerfTrade[];
  splits: PerfSplit[];
  symbols: string[];
  series: [string, WeeklyRows][];
  today: ISODate;
  /** False for the preview while fetching: the weekly result alone. */
  analytics: boolean;
}

const toMap = (rows: WeeklyRows) => new Map(rows.map(([d, c]) => [mondayOf(d), c]));

/** Only the series the computation reads, as entries. */
function seriesOf(symbols: string[], got: ReadonlyMap<string, WeeklyRows>): [string, WeeklyRows][] {
  const need = new Set<string>([...symbols, ...BENCHMARKS, FX_SYMBOL]);
  return [...need].filter((s) => got.has(s)).map((s) => [s, got.get(s)!]);
}

export function requestOf(
  ledger: PerfLedger,
  symbols: string[],
  got: ReadonlyMap<string, WeeklyRows>,
  today: ISODate,
  analytics: boolean,
): PerfRequest {
  return { trades: ledger.trades, splits: ledger.splits, symbols, series: seriesOf(symbols, got), today, analytics };
}

/** Weekly performance alone (the preview while fetching); a series not in hand is valued at own trade prices. */
export function performanceOf(
  ledger: PerfLedger,
  symbols: string[],
  got: ReadonlyMap<string, WeeklyRows>,
  today: ISODate,
): PerfResult | null {
  const fx = got.get(FX_SYMBOL);
  return weeklyPerformance({
    trades: ledger.trades,
    splits: ledger.splits,
    prices: new Map(symbols.filter((s) => got.has(s)).map((s) => [s, toMap(got.get(s)!)])),
    fx: fx ? toMap(fx) : null,
    benchmarks: new Map(BENCHMARKS.filter((s) => got.has(s)).map((s) => [s, toMap(got.get(s)!)])),
    until: mondayOf(today),
  });
}

/** Performance and analytics from the series in hand. */
export function draw(
  ledger: PerfLedger,
  symbols: string[],
  got: ReadonlyMap<string, WeeklyRows>,
  today: ISODate,
): PerfOutput {
  const result = performanceOf(ledger, symbols, got, today);
  const analytics = result ? perfAnalytics({ trades: ledger.trades, splits: ledger.splits, result }) : null;
  return { result, analytics };
}

/** One request, computed here (the worker's body, and the main-thread fallback). */
export function computePerf(req: PerfRequest): PerfOutput {
  const ledger = { trades: req.trades, splits: req.splits };
  const got = new Map(req.series);
  return req.analytics
    ? draw(ledger, req.symbols, got, req.today)
    : { result: performanceOf(ledger, req.symbols, got, req.today), analytics: null };
}
