import { mondayOf, weeklyPerformance, type PerfResult, type PerfSplit, type PerfTrade } from '@/domain/performance';
import type { ISODate } from '@/domain/types';
import { perfAnalytics, type PerfAnalytics } from '@/domain/perfAnalytics';
import {
  exchangeParam,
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
import { chooseBulkFirsts } from './bulkPlan';
import { sparkOf } from './showcase';
import { isOffline } from './fetchGuard';
import { forgetDrawn, getController, setController, setPerfStatus as set, type TrailItem } from './perfJobStore';

export {
  cancelPerfJob,
  lastDrawn,
  markPerfSeen,
  onPerfStatus,
  perfJobStatus,
  resetPerfJob,
  usePerfJob,
  type PerfStatus,
} from './perfJobStore';

/**
 * The price fetch as one app-wide job: it lives in this module, not in the page, so it keeps going while the user
 * is on other pages (a pill in the layout shows its progress) and its result is there when they come back.
 */

/** Benchmarks: Nasdaq-100, S&P 500 and gold (GLD tracks the gold price in USD). */
export const BENCHMARKS = ['QQQ', 'SPY', 'GLD'] as const;
export const FX_SYMBOL = 'USD/THB';
/** How many finished symbols the progress view keeps for its chip trail. */
const TRAIL = 14;
/** Fewest ms between preview redraws: a grouped Massive week lands many tickers at once. */
export const PREVIEW_EVERY_MS = 1500;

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

/**
 * The exchanges each ticker traded on (Twelve Data's `exchange`, from the notes' MICs), the newest trade's first:
 * that one prices the ticker; any other is fetched and stored apart so none overwrites another. A ticker with no
 * mapped exchange has the single entry undefined (asked by ticker alone).
 */
export function exchangesOf(trades: readonly PerfTrade[]): Map<string, (string | undefined)[]> {
  const out = new Map<string, (string | undefined)[]>();
  for (const t of [...trades].sort((a, b) => b.date.localeCompare(a.date))) {
    const list = out.get(t.symbol) ?? [];
    const ex = exchangeParam(t.mic);
    if (!list.includes(ex)) out.set(t.symbol, [...list, ex]);
    else out.set(t.symbol, list);
  }
  return out;
}

const toMap = (rows: WeeklyRows) => new Map(rows.map(([d, c]) => [mondayOf(d), c]));

interface PriceJob {
  symbol: string;
  adjust: Adjust;
  /** Twelve Data's exchange for this series (see exchangesOf); none asks by ticker alone. */
  exchange?: string | undefined;
  /** The series that prices the ticker; the others of a ticker on several exchanges are only kept apart. */
  primary: boolean;
  /** First Monday this series is needed from: the ledger's first week, or a ticker's own first trade. */
  from: ISODate;
  needUntil: ISODate;
  /** What the store lacks; null when it covers this series. */
  pending: { start: ISODate; update: boolean; exchange: string | undefined } | null;
}

/** The first Monday any trade needs. */
const firstWeek = (ledger: PerfLedger): ISODate =>
  mondayOf(ledger.trades.reduce((m, t) => (t.date < m ? t.date : m), ledger.trades[0]!.date));

/** Each ticker's first Monday: no units are held before it, so no earlier close is used. */
function firstWeeks(ledger: PerfLedger): Map<string, ISODate> {
  const first = new Map<string, ISODate>();
  for (const t of ledger.trades) if (t.date < (first.get(t.symbol) ?? '9999')) first.set(t.symbol, t.date);
  return new Map([...first].map(([s, d]) => [s, mondayOf(d)]));
}

/**
 * Fetch order of the holdings: those still held today first (they make up the value now, the charts' right edge),
 * then the ones sold out; each group by USD spent buying it, most first (ties by name).
 */
function fetchOrder(
  ledger: PerfLedger,
  symbols: readonly string[],
  until: ReadonlyMap<string, ISODate>,
  today: ISODate,
) {
  const spent = new Map<string, number>();
  for (const t of ledger.trades) {
    if (t.type === 'BUY') spent.set(t.symbol, (spent.get(t.symbol) ?? 0) + Math.abs(t.flowUSD));
  }
  const sold = (s: string) => (until.get(s) === today ? 0 : 1);
  return [...symbols].sort(
    (x, y) => sold(x) - sold(y) || (spent.get(y) ?? 0) - (spent.get(x) ?? 0) || x.localeCompare(y),
  );
}

const earlier = (a: ISODate, b: ISODate): ISODate => (a < b ? a : b);

/** Every series the result needs, each with what the store still lacks. */
async function planJobs(ledger: PerfLedger, symbols: string[], today: ISODate): Promise<PriceJob[]> {
  const from = firstWeek(ledger);
  const own = firstWeeks(ledger);
  const until = heldUntil(ledger, today);
  const exchanges = exchangesOf(ledger.trades);
  // Fetch order shapes the preview: QQQ for the comparison line, then what is held today, biggest first. A held benchmark comes
  // twice; its raw series (the holding's, after) is the one kept in hand.
  const wanted: Omit<PriceJob, 'pending'>[] = [
    { symbol: FX_SYMBOL, adjust: 'none', from, needUntil: today, primary: true },
    ...BENCHMARKS.map((symbol) => ({ symbol, adjust: 'splits' as const, from, needUntil: today, primary: true })),
    ...fetchOrder(ledger, symbols, until, today).flatMap((symbol) =>
      (exchanges.get(symbol) ?? [undefined]).map((exchange, i) => ({
        symbol,
        adjust: 'none' as const,
        exchange,
        primary: i === 0,
        from: own.get(symbol) ?? from,
        needUntil: until.get(symbol) ?? today,
      })),
    ),
  ];
  return Promise.all(
    wanted.map(async (j) => ({
      ...j,
      pending: await pendingFetch(j.symbol, {
        from: j.from,
        needUntil: j.needUntil,
        today,
        adjust: j.adjust,
        exchange: j.exchange,
      }),
    })),
  );
}

/** A series Massive asks for, with the start a first fetch stores (none for an update). */
interface PlannedWant extends BulkWant {
  firstFrom?: ISODate;
  /** The stored series to merge into (see PriceJob.exchange). */
  exchange?: string | undefined;
}

/**
 * What Massive can serve: stock series (raw closes; not USD/THB, not the split-adjusted benchmarks) whose missing
 * weeks are all inside its free plan. Updates of stored series always; first fetches when that finishes sooner than
 * Twelve Data alone (`chooseBulkFirsts`: recently bought tickers, or ones inside weeks an update asks for anyway).
 */
function bulkWants(jobs: readonly PriceJob[], todayNY: ISODate): PlannedWant[] {
  const eligible = jobs.flatMap((j): PlannedWant[] =>
    j.pending && j.primary && j.adjust === 'none' && j.symbol !== FX_SYMBOL && withinPlan(j.pending.start, todayNY)
      ? [
          {
            symbol: j.symbol,
            exchange: j.pending.exchange,
            start: j.pending.start,
            through: mondayOf(earlier(j.needUntil, todayNY)),
            ...(j.pending.update ? {} : { firstFrom: j.from }),
          },
        ]
      : [],
  );
  const updates = eligible.filter((w) => !w.firstFrom);
  const firsts = eligible.filter((w) => w.firstFrom);
  const twelveFixed = jobs.filter((j) => j.pending).length - eligible.length;
  return [...updates, ...chooseBulkFirsts(updates, firsts, twelveFixed)];
}

/**
 * Rough minutes an update takes: past each quota's first minute, every further batch waits a minute. The two
 * providers run side by side, so the slower one sets the time.
 */
export function etaMinutes(bulkCalls: number, twelveCalls: number): number {
  return (
    1 +
    Math.max(
      Math.floor(Math.max(bulkCalls - 1, 0) / MASSIVE_PER_MINUTE),
      Math.floor(Math.max(twelveCalls - 1, 0) / PER_MINUTE),
    )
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
  let current = '';
  let waitUntil: number | null = null;
  let preview: PerfResult | null = null;
  const emit = () => {
    if (visible()) set({ kind: 'loading', done, total, current, waitUntil, trail, preview });
  };
  return {
    done: () => done,
    addTotal(n: number) {
      total += n;
    },
    show(symbol: string, until: number | null = null) {
      current = symbol;
      waitUntil = until;
      emit();
    },
    /** A new draw of the series in hand, shown with the current progress. */
    preview(result: PerfResult | null) {
      preview = result;
      emit();
    },
    finish(item: TrailItem) {
      done++;
      trail = [...trail, item].slice(-TRAIL);
    },
  };
}

type Progress = ReturnType<typeof progressView>;

/**
 * Calls `run` at most once per `everyMs`, the last call always landing (trailing): series arrive one by one from
 * Twelve Data and in a burst from Massive. `stop` drops a redraw still waiting.
 */
function throttled(run: () => void, everyMs: number): { request: () => void; stop: () => void } {
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  return {
    request() {
      if (timer) return;
      timer = setTimeout(
        () => {
          timer = null;
          last = Date.now();
          run();
        },
        Math.max(0, last + everyMs - Date.now()),
      );
    },
    stop() {
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}

interface BulkOutcome {
  rows: Map<string, WeeklyRows>;
  requests: number;
  error: BulkErrorKind | null;
}

/** Massive's grouped weeks, merged into the store; a failure leaves every ticker to Twelve Data. */
async function bulkPhase(
  wants: readonly PlannedWant[],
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
    const want = new Map(wants.map((w) => [w.symbol, w]));
    const rows = new Map<string, WeeklyRows>();
    for (const [symbol, r] of fresh) {
      const w = want.get(symbol);
      rows.set(symbol, await storeWeeks(symbol, 'none', r, o.today, w?.firstFrom, w?.exchange));
    }
    return { rows, requests, error: null };
  } catch (e) {
    if (!(e instanceof BulkError)) throw e;
    return { rows: new Map(), requests, error: e.kind };
  }
}

/** One series into `got` (its trail item carries the closes for the showcase); a ticker the provider doesn't know
 * (delisted, renamed) is valued at own trade prices. */
async function read(
  job: PriceJob,
  fetchRows: () => Promise<WeeklyRows>,
  got: Map<string, WeeklyRows>,
  tickerOnly: ReadonlySet<PriceJob>,
): Promise<TrailItem> {
  try {
    const rows = await fetchRows();
    if (job.primary) got.set(job.symbol, rows);
    const source = tickerOnly.has(job) ? 'TICKER' : job.pending ? 'NET' : 'STORED';
    return { symbol: job.symbol, source, spark: sparkOf(rows) };
  } catch (e) {
    if (!(e instanceof PriceError && e.kind === 'NOT_FOUND')) throw e;
    return { symbol: job.symbol, source: 'MISSING' };
  }
}

/**
 * `storedOnly`: draw from what IndexedDB holds, with no request and no progress view (the page does this on arrival,
 * so charts are there without pressing the button), and count what an update would ask for. Stays idle when nothing
 * is stored yet. Otherwise the series the store covers are read first; then, with a Massive key, one grouped request
 * per missing week updates the stored stock series while Twelve Data fetches the rest (separate quotas, so side by
 * side); a ticker the grouped days lacked goes to Twelve Data once they are done.
 */
export async function startPerfJob(
  ledger: PerfLedger,
  apiKey: string,
  today: ISODate,
  { storedOnly = false }: { storedOnly?: boolean } = {},
): Promise<void> {
  if (!ledger.trades.length) return;
  if (!storedOnly && isOffline()) {
    set({ kind: 'error', error: 'OFFLINE', message: 'Offline' });
    return;
  }
  getController()?.abort();
  const ctl = new AbortController();
  setController(ctl);
  const mine = () => getController() === ctl;
  const symbols = [...new Set(ledger.trades.map((t) => t.symbol))].sort();
  const bulkKey = readMassiveKey().trim();
  const todayNY = earlier(newYorkDate(), today);
  const got = new Map<string, WeeklyRows>();
  /** Series whose exchange the provider refused. */
  const tickerOnly = new Set<PriceJob>();
  /** What an update would ask for, reported after a storedOnly run. */
  let ahead: { pending: number; eta: number } | undefined;
  let requests = 0;
  let bulkError: BulkErrorKind | null = null;
  let redraw: ReturnType<typeof throttled> | null = null;
  const closes = (job: PriceJob, view?: Progress) =>
    weeklyCloses(job.symbol, {
      apiKey,
      from: job.from,
      needUntil: job.needUntil,
      today,
      adjust: job.adjust,
      exchange: job.exchange,
      onFallback: () => tickerOnly.add(job),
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
    for (const job of storedOnly ? jobs : jobs.filter((j) => !j.pending))
      await read(job, () => closes(job), got, tickerOnly);
    if (!storedOnly) {
      const inBulk = new Set(wants.map((w) => w.symbol));
      const bulked = (j: PriceJob) => j.primary && inBulk.has(j.symbol);
      const twelveOnly = pending.filter((j) => !bulked(j));
      const view = progressView(mine, bulkCalls + twelveOnly.length);
      // Charts from the first click: what the store holds (or own trade prices alone), redrawn as series arrive.
      view.preview(performanceOf(ledger, symbols, got, today));
      redraw = throttled(() => {
        if (mine()) view.preview(performanceOf(ledger, symbols, got, today));
      }, PREVIEW_EVERY_MS);
      const twelve = async (list: readonly PriceJob[]) => {
        for (const job of list) {
          view.show(job.symbol);
          view.finish(await read(job, () => closes(job, view), got, tickerOnly));
          redraw?.request();
        }
      };
      const [bulk] = await Promise.all([
        wants.length
          ? bulkPhase(wants, { apiKey: bulkKey, todayNY, today, signal: ctl.signal, view })
          : Promise.resolve<BulkOutcome>({ rows: new Map(), requests: 0, error: null }),
        twelve(twelveOnly),
      ]);
      requests += bulk.requests;
      bulkError = bulk.error;
      for (const [symbol, rows] of bulk.rows) got.set(symbol, rows);
      if (bulk.rows.size) redraw?.request();
      const rest = pending.filter((j) => bulked(j) && !bulk.rows.has(j.symbol));
      // The grouped estimate becomes the requests actually sent, plus the tickers left over.
      view.addTotal(bulk.requests - bulkCalls + rest.length);
      await twelve(rest);
    }
  } catch (e) {
    redraw?.stop();
    if (ctl.signal.aborted || !mine()) return;
    setController(null);
    // Stop the other provider's requests still in flight.
    ctl.abort();
    set(
      e instanceof PriceError
        ? { kind: 'error', error: e.kind, message: e.message }
        : { kind: 'error', error: 'UNKNOWN', message: e instanceof Error ? e.message : String(e) },
    );
    return;
  }
  redraw?.stop();
  if (!mine()) return;
  setController(null);
  if (storedOnly && got.size === 0) {
    // Nothing stored for these trades: an older ledger's charts must not stay up.
    forgetDrawn();
    set({ kind: 'idle' });
    return;
  }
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
    tickerOnly: [...new Set([...tickerOnly].map((j) => j.symbol))].sort(),
  });
}

/** Performance and analytics from the series in hand. */
export function draw(
  ledger: PerfLedger,
  symbols: string[],
  got: ReadonlyMap<string, WeeklyRows>,
  today: ISODate,
): { result: PerfResult | null; analytics: PerfAnalytics | null } {
  const result = performanceOf(ledger, symbols, got, today);
  const analytics = result ? perfAnalytics({ trades: ledger.trades, splits: ledger.splits, result }) : null;
  return { result, analytics };
}

/** Weekly performance alone (the preview while fetching); a series not in hand is valued at own trade prices. */
function performanceOf(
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
