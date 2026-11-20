import { mondayOf, type PerfResult } from '@/domain/performance';
import type { PerfAnalytics } from '@/domain/perfAnalytics';
import type { ISODate } from '@/domain/types';
import { sampleTransactions } from '@/features/dashboard/sample';
import { sampleWeekly } from '@/features/dashboard/samplePrices';
import { tickersOf } from '@/features/colors/colorStore';
import { assignColors, EMPTY_STORE, resolveColors } from '@/features/colors/tickerColors';
import { BENCHMARKS, draw, FX_SYMBOL } from './perfJob';
import { perfTradesOf } from './perfTrades';
import { keepSamplePerf, peekSamplePerf } from './samplePerfCache';

export interface SamplePerf {
  result: PerfResult | null;
  analytics: PerfAnalytics | null;
  colors: Record<string, string>;
}

/**
 * The Dashboard's sample portfolio on the Experimental page: the same trades, with weekly closes taken from the
 * sample's own price paths. Nothing is fetched or stored.
 */
export function samplePerformance(today: ISODate): SamplePerf {
  const txs = sampleTransactions(today);
  const trades = perfTradesOf(txs);
  const ledger = { trades, splits: [] };
  const symbols = [...new Set(trades.map((t) => t.symbol))].sort();
  const from = mondayOf(trades.reduce((m, t) => (t.date < m ? t.date : m), today));
  const got = new Map([...symbols, ...BENCHMARKS, FX_SYMBOL].map((s) => [s, sampleWeekly(s, from, today)] as const));
  return {
    ...draw(ledger, symbols, got, today),
    colors: resolveColors(assignColors(EMPTY_STORE, tickersOf(txs))),
  };
}

/** The same, computed once per date (the tour builds it ahead of the page). */
export function cachedSamplePerformance(today: ISODate): SamplePerf {
  const kept = peekSamplePerf(today);
  if (kept) return kept;
  const perf = samplePerformance(today);
  keepSamplePerf(today, perf);
  return perf;
}
