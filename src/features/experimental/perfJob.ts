import { mondayOf, weeklyPerformance, type PerfSplit, type PerfTrade } from '@/domain/performance';
import type { ISODate } from '@/domain/types';
import { perfAnalytics } from '@/domain/perfAnalytics';
import { PriceError, weeklyCloses, type WeeklyRows } from './twelveData';
import { getController, setController, setPerfStatus as set, type TrailItem } from './perfJobStore';

export { cancelPerfJob, markPerfSeen, perfJobStatus, usePerfJob, type PerfStatus } from './perfJobStore';

/**
 * The price fetch as one app-wide job: it lives in this module, not in the page, so it keeps going while the user
 * is on other pages (a pill in the layout shows its progress) and its result is there when they come back.
 */

/** Benchmarks: Nasdaq-100, S&P 500 and gold (GLD tracks the gold price in USD). */
export const BENCHMARKS = ['QQQ', 'SPY', 'GLD'] as const;
const FX_SYMBOL = 'USD/THB';
/** How many finished symbols the progress view keeps for its chip trail. */
const TRAIL = 14;

export interface PerfLedger {
  trades: PerfTrade[];
  splits: PerfSplit[];
}

/** Each ticker's last needed day: today while any is held, else its last trade (prices after that never matter). */
function heldUntil(ledger: PerfLedger, today: ISODate): Map<string, ISODate> {
  const units = new Map<string, number>();
  const last = new Map<string, ISODate>();
  for (const t of ledger.trades) {
    const sign = t.type === 'SEL' || t.type === 'OUT' ? -1 : 1;
    units.set(t.symbol, (units.get(t.symbol) ?? 0) + sign * t.units);
    if (t.date > (last.get(t.symbol) ?? '')) last.set(t.symbol, t.date);
  }
  // A split multiplies units: it never turns a position that is still held into nothing, or the reverse.
  return new Map([...last].map(([s, d]) => [s, (units.get(s) ?? 0) > 1e-6 ? today : d]));
}

const toMap = (rows: WeeklyRows) => new Map(rows.map(([d, c]) => [mondayOf(d), c]));

/**
 * `storedOnly`: draw from what IndexedDB holds, with no request and no progress view (the page does this on arrival,
 * so charts are there without pressing the button). Stays idle when nothing is stored yet.
 */
export async function startPerfJob(
  ledger: PerfLedger,
  apiKey: string,
  today: ISODate,
  { storedOnly = false }: { storedOnly?: boolean } = {},
): Promise<void> {
  if (!ledger.trades.length) return;
  getController()?.abort();
  const ctl = new AbortController();
  setController(ctl);
  const mine = () => getController() === ctl;
  const from = mondayOf(ledger.trades.reduce((m, t) => (t.date < m ? t.date : m), ledger.trades[0]!.date));
  const symbols = [...new Set(ledger.trades.map((t) => t.symbol))].sort();
  const until = heldUntil(ledger, today);
  const jobs: { symbol: string; adjust: 'none' | 'splits'; needUntil: ISODate }[] = [
    { symbol: FX_SYMBOL, adjust: 'none', needUntil: today },
    ...BENCHMARKS.map((symbol) => ({ symbol, adjust: 'splits' as const, needUntil: today })),
    ...symbols.map((symbol) => ({ symbol, adjust: 'none' as const, needUntil: until.get(symbol) ?? today })),
  ];
  const got = new Map<string, WeeklyRows>();
  let trail: TrailItem[] = [];
  let requests = 0;
  let stale = false;
  const progress = (i: number, waitUntil: number | null) => {
    if (!mine() || storedOnly) return;
    set({ kind: 'loading', done: i, total: jobs.length, current: jobs[i]!.symbol, waitUntil, trail });
  };
  try {
    for (const [i, job] of jobs.entries()) {
      progress(i, null);
      let source: TrailItem['source'] = 'STORED';
      try {
        const rows = await weeklyCloses(job.symbol, {
          apiKey,
          from,
          needUntil: job.needUntil,
          today,
          adjust: job.adjust,
          signal: ctl.signal,
          storedOnly,
          onStale: () => {
            stale = true;
          },
          onWait: (ms) => progress(i, Date.now() + ms),
          onRequest: () => {
            source = 'NET';
            requests++;
            progress(i, null);
          },
        });
        got.set(job.symbol, rows);
      } catch (e) {
        // A ticker the provider doesn't know (delisted, renamed) is valued at own trade prices instead.
        if (!(e instanceof PriceError && e.kind === 'NOT_FOUND')) throw e;
        source = 'MISSING';
      }
      trail = [...trail, { symbol: job.symbol, source }].slice(-TRAIL);
    }
  } catch (e) {
    if (ctl.signal.aborted || !mine()) return;
    setController(null);
    set(
      e instanceof PriceError
        ? { kind: 'error', error: e.kind, message: e.message }
        : { kind: 'error', error: 'UNKNOWN', message: e instanceof Error ? e.message : String(e) },
    );
    return;
  }
  if (!mine()) return;
  setController(null);
  if (storedOnly && got.size === 0) return;
  const fx = got.get(FX_SYMBOL);
  const result = weeklyPerformance({
    trades: ledger.trades,
    splits: ledger.splits,
    prices: new Map(symbols.filter((s) => got.has(s)).map((s) => [s, toMap(got.get(s)!)])),
    fx: fx ? toMap(fx) : null,
    benchmarks: new Map(BENCHMARKS.filter((s) => got.has(s)).map((s) => [s, toMap(got.get(s)!)])),
    until: mondayOf(today),
  });
  const analytics = result ? perfAnalytics({ trades: ledger.trades, splits: ledger.splits, result }) : null;
  set({ kind: 'ready', result, analytics, requests, seen: storedOnly, fromStore: storedOnly, stale });
}
