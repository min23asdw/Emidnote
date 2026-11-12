import { mondayOf, weeklyPerformance, type PerfSplit, type PerfTrade } from '@/domain/performance';
import type { ISODate } from '@/domain/types';
import { perfAnalytics } from '@/domain/perfAnalytics';
import { needsRequest, PriceError, weeklyCloses, type Adjust, type WeeklyRows } from './twelveData';
import { getController, setController, setPerfStatus as set, type TrailItem } from './perfJobStore';

export { cancelPerfJob, markPerfSeen, onPerfStatus, perfJobStatus, usePerfJob, type PerfStatus } from './perfJobStore';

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

/**
 * Each ticker's last needed day: today while any is held, else its last trade (prices after that never matter).
 * Units are replayed with splits the way `weeklyPerformance` does: a split applies to the units held on its day,
 * before that day's trades, so a reverse split then a full sale ends the holding, and a split then a partial sale
 * does not.
 */
export function heldUntil(ledger: PerfLedger, today: ISODate): Map<string, ISODate> {
  type Event = { date: ISODate; symbol: string } & ({ ratio: number } | { delta: number });
  const events: Event[] = [
    ...ledger.splits.map((s) => ({ date: s.date, symbol: s.symbol, ratio: s.ratio })),
    ...ledger.trades.map((t) => ({
      date: t.date,
      symbol: t.symbol,
      delta: (t.type === 'SEL' || t.type === 'OUT' ? -1 : 1) * t.units,
    })),
  ].sort((a, b) => a.date.localeCompare(b.date) || Number('delta' in a) - Number('delta' in b));
  const units = new Map<string, number>();
  const last = new Map<string, ISODate>();
  for (const e of events) {
    const u = units.get(e.symbol) ?? 0;
    if ('ratio' in e) {
      units.set(e.symbol, u * e.ratio);
      continue;
    }
    units.set(e.symbol, Math.max(0, u + e.delta));
    if (e.date > (last.get(e.symbol) ?? '')) last.set(e.symbol, e.date);
  }
  return new Map([...last].map(([s, d]) => [s, (units.get(s) ?? 0) > 1e-6 ? today : d]));
}

const toMap = (rows: WeeklyRows) => new Map(rows.map(([d, c]) => [mondayOf(d), c]));

interface PriceJob {
  symbol: string;
  adjust: Adjust;
  needUntil: ISODate;
  /** The store doesn't cover it: a request goes out. */
  net: boolean;
}

/** The first Monday any trade needs. */
const firstWeek = (ledger: PerfLedger): ISODate =>
  mondayOf(ledger.trades.reduce((m, t) => (t.date < m ? t.date : m), ledger.trades[0]!.date));

/** Every series the result needs, each marked with whether the store already covers it. */
async function planJobs(ledger: PerfLedger, symbols: string[], today: ISODate): Promise<PriceJob[]> {
  const from = firstWeek(ledger);
  const until = heldUntil(ledger, today);
  const wanted: Omit<PriceJob, 'net'>[] = [
    { symbol: FX_SYMBOL, adjust: 'none', needUntil: today },
    ...BENCHMARKS.map((symbol) => ({ symbol, adjust: 'splits' as const, needUntil: today })),
    ...symbols.map((symbol) => ({ symbol, adjust: 'none' as const, needUntil: until.get(symbol) ?? today })),
  ];
  return Promise.all(
    wanted.map(async (j) => ({
      ...j,
      net: await needsRequest(j.symbol, { from, needUntil: j.needUntil, today, adjust: j.adjust }),
    })),
  );
}

/**
 * `storedOnly`: draw from what IndexedDB holds, with no request and no progress view (the page does this on arrival,
 * so charts are there without pressing the button), and count what an update would ask for. Stays idle when nothing
 * is stored yet. Otherwise the series the store covers are read first, then the progress view counts only the
 * requests (user feedback: a ring over every ticker looked like a full refetch).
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
  const from = firstWeek(ledger);
  const symbols = [...new Set(ledger.trades.map((t) => t.symbol))].sort();
  const got = new Map<string, WeeklyRows>();
  let pending = 0;
  let requests = 0;
  try {
    const planned = await planJobs(ledger, symbols, today);
    pending = planned.filter((j) => j.net).length;
    const jobs = storedOnly ? planned : [...planned.filter((j) => !j.net), ...planned.filter((j) => j.net)];
    const firstNet = jobs.length - pending;
    let trail: TrailItem[] = [];
    const progress = (i: number, waitUntil: number | null) => {
      if (!mine() || storedOnly || i < firstNet) return;
      set({ kind: 'loading', done: i - firstNet, total: pending, current: jobs[i]!.symbol, waitUntil, trail });
    };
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
          onWait: (ms) => progress(i, Date.now() + ms),
          onRequest: () => {
            source = 'NET';
            requests++;
          },
        });
        got.set(job.symbol, rows);
      } catch (e) {
        // A ticker the provider doesn't know (delisted, renamed) is valued at own trade prices instead.
        if (!(e instanceof PriceError && e.kind === 'NOT_FOUND')) throw e;
        source = 'MISSING';
      }
      if (job.net) trail = [...trail, { symbol: job.symbol, source }].slice(-TRAIL);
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
  const left = storedOnly ? pending : 0;
  set({
    kind: 'ready',
    result,
    analytics,
    requests,
    seen: storedOnly,
    fromStore: storedOnly,
    stale: left > 0,
    pending: left,
  });
}
