import { mondayOf, weeklyPerformance, type PerfSplit, type PerfTrade } from '@/domain/performance';
import type { ISODate } from '@/domain/types';
import { perfAnalytics } from '@/domain/perfAnalytics';
import {
  PER_MINUTE,
  pendingFetch,
  PriceError,
  storeWeeks,
  weeklyCloses,
  type Adjust,
  type WeeklyRows,
} from './twelveData';
import {
  BulkError,
  bulkWeekly,
  bulkWeeks,
  MASSIVE_PER_MINUTE,
  newYorkDate,
  readMassiveKey,
  withinPlan,
  type BulkErrorKind,
  type BulkWant,
} from './massive';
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
  /** What the store lacks; null when it covers this series. */
  pending: { start: ISODate; update: boolean } | null;
}

/** The first Monday any trade needs. */
const firstWeek = (ledger: PerfLedger): ISODate =>
  mondayOf(ledger.trades.reduce((m, t) => (t.date < m ? t.date : m), ledger.trades[0]!.date));

const earlier = (a: ISODate, b: ISODate): ISODate => (a < b ? a : b);

/** Every series the result needs, each with what the store still lacks. */
async function planJobs(ledger: PerfLedger, symbols: string[], today: ISODate): Promise<PriceJob[]> {
  const from = firstWeek(ledger);
  const until = heldUntil(ledger, today);
  const wanted: Omit<PriceJob, 'pending'>[] = [
    { symbol: FX_SYMBOL, adjust: 'none', needUntil: today },
    ...BENCHMARKS.map((symbol) => ({ symbol, adjust: 'splits' as const, needUntil: today })),
    ...symbols.map((symbol) => ({ symbol, adjust: 'none' as const, needUntil: until.get(symbol) ?? today })),
  ];
  return Promise.all(
    wanted.map(async (j) => ({
      ...j,
      pending: await pendingFetch(j.symbol, { from, needUntil: j.needUntil, today, adjust: j.adjust }),
    })),
  );
}

/**
 * What Massive can bring up to date: stored series of stocks (raw closes; not USD/THB, not the split-adjusted
 * benchmarks) whose missing weeks are all inside its free plan. First fetches stay on Twelve Data.
 */
function bulkWants(jobs: readonly PriceJob[], todayNY: ISODate): BulkWant[] {
  return jobs.flatMap((j) =>
    j.pending?.update && j.adjust === 'none' && j.symbol !== FX_SYMBOL && withinPlan(j.pending.start, todayNY)
      ? [{ symbol: j.symbol, start: j.pending.start, through: mondayOf(earlier(j.needUntil, todayNY)) }]
      : [],
  );
}

/** Rough minutes an update takes: past each quota's first minute, every further batch waits a minute. */
export function etaMinutes(bulkCalls: number, twelveCalls: number): number {
  return (
    1 +
    Math.floor(Math.max(bulkCalls - 1, 0) / MASSIVE_PER_MINUTE) +
    Math.floor(Math.max(twelveCalls - 1, 0) / PER_MINUTE)
  );
}

/**
 * The progress view. `total` counts requests, not tickers (user feedback: a ring over every ticker looked like a
 * full refetch).
 */
function progressView(visible: () => boolean, initialTotal: number) {
  let total = initialTotal;
  let done = 0;
  let trail: TrailItem[] = [];
  return {
    done: () => done,
    setTotal(n: number) {
      total = n;
    },
    show(current: string, waitUntil: number | null = null) {
      if (visible()) set({ kind: 'loading', done, total, current, waitUntil, trail });
    },
    finish(item: TrailItem) {
      done++;
      trail = [...trail, item].slice(-TRAIL);
    },
  };
}

type Progress = ReturnType<typeof progressView>;

interface BulkOutcome {
  rows: Map<string, WeeklyRows>;
  requests: number;
  error: BulkErrorKind | null;
}

/** Massive's grouped weeks, merged into the store; a failure leaves every ticker to Twelve Data. */
async function bulkPhase(
  wants: readonly BulkWant[],
  o: { apiKey: string; todayNY: ISODate; today: ISODate; signal: AbortSignal; view: Progress },
): Promise<BulkOutcome> {
  let requests = 0;
  let day = '';
  const chip = () => o.view.finish({ symbol: `US ${day.slice(5)}`, source: 'NET' });
  try {
    const fresh = await bulkWeekly(wants, {
      apiKey: o.apiKey,
      todayNY: o.todayNY,
      signal: o.signal,
      onWait: (ms) => o.view.show(`US ${day}`, Date.now() + ms),
      onRequest: (d) => {
        if (requests++) chip();
        day = d;
        o.view.show(`US ${d}`);
      },
    });
    if (requests) chip();
    const rows = new Map<string, WeeklyRows>();
    for (const [symbol, r] of fresh) rows.set(symbol, await storeWeeks(symbol, 'none', r, o.today));
    return { rows, requests, error: null };
  } catch (e) {
    if (!(e instanceof BulkError)) throw e;
    return { rows: new Map(), requests, error: e.kind };
  }
}

/** One series into `got`; a ticker the provider doesn't know (delisted, renamed) is valued at own trade prices. */
async function read(
  job: PriceJob,
  fetchRows: () => Promise<WeeklyRows>,
  got: Map<string, WeeklyRows>,
): Promise<TrailItem['source']> {
  try {
    got.set(job.symbol, await fetchRows());
    return job.pending ? 'NET' : 'STORED';
  } catch (e) {
    if (!(e instanceof PriceError && e.kind === 'NOT_FOUND')) throw e;
    return 'MISSING';
  }
}

/**
 * `storedOnly`: draw from what IndexedDB holds, with no request and no progress view (the page does this on arrival,
 * so charts are there without pressing the button), and count what an update would ask for. Stays idle when nothing
 * is stored yet. Otherwise the series the store covers are read first; then, with a Massive key, one grouped request
 * per missing week updates the stored stock series; Twelve Data fetches the rest.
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
  const bulkKey = readMassiveKey().trim();
  const todayNY = earlier(newYorkDate(), today);
  const got = new Map<string, WeeklyRows>();
  /** What an update would ask for, reported after a storedOnly run. */
  let ahead: { pending: number; eta: number } | undefined;
  let requests = 0;
  let bulkError: BulkErrorKind | null = null;
  const closes = (job: PriceJob, view?: Progress) =>
    weeklyCloses(job.symbol, {
      apiKey,
      from,
      needUntil: job.needUntil,
      today,
      adjust: job.adjust,
      signal: ctl.signal,
      storedOnly,
      onWait: (ms) => view?.show(job.symbol, Date.now() + ms),
      onRequest: () => {
        requests++;
        view?.show(job.symbol);
      },
    });
  try {
    const jobs = await planJobs(ledger, symbols, today);
    const pending = jobs.filter((j) => j.pending);
    const wants = bulkKey ? bulkWants(pending, todayNY) : [];
    const bulkCalls = bulkWeeks(wants).length;
    ahead = { pending: pending.length, eta: etaMinutes(bulkCalls, pending.length - wants.length) };
    for (const job of storedOnly ? jobs : jobs.filter((j) => !j.pending)) await read(job, () => closes(job), got);
    if (!storedOnly) {
      const view = progressView(mine, bulkCalls + pending.length - wants.length);
      const bulk: BulkOutcome = wants.length
        ? await bulkPhase(wants, { apiKey: bulkKey, todayNY, today, signal: ctl.signal, view })
        : { rows: new Map(), requests: 0, error: null };
      requests += bulk.requests;
      bulkError = bulk.error;
      for (const [symbol, rows] of bulk.rows) got.set(symbol, rows);
      const rest = pending.filter((j) => !bulk.rows.has(j.symbol));
      view.setTotal(view.done() + rest.length);
      for (const job of rest) {
        view.show(job.symbol);
        view.finish({ symbol: job.symbol, source: await read(job, () => closes(job, view), got) });
      }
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
  const left = storedOnly ? (ahead?.pending ?? 0) : 0;
  set({
    kind: 'ready',
    ...draw(ledger, symbols, got, today),
    requests,
    seen: storedOnly,
    fromStore: storedOnly,
    stale: left > 0,
    pending: left,
    etaMin: left ? (ahead?.eta ?? 0) : 0,
    bulkError,
  });
}

/** Performance and analytics from the series in hand. */
function draw(ledger: PerfLedger, symbols: string[], got: Map<string, WeeklyRows>, today: ISODate) {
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
  return { result, analytics };
}
