import { z } from 'zod';
import type { ISODate, Transaction } from '@/domain/types';
import { splitId, type StockSplit } from '@/domain/stockSplits';
import type { EmidDB } from '@/db/dexie';
import {
  clearFetchError,
  readFetchedSplits,
  writeFetchedSplits,
  writeFetchError,
} from '@/features/transactions/splitStore';
import { applyTrustedSplits, readStatementSymbols } from '@/features/transactions/trustedSplits';
import { BulkError, MASSIVE_ORIGIN, massiveSlot, newYorkDate, readMassiveKey } from './massive';
import { readConsent } from './twelveData';
import { guardSignal, isOffline } from './fetchGuard';

/**
 * Splits from Massive's `/stocks/v1/splits` (user feedback: a stock sold before its split looked wrong beside
 * today's quotes, and the statements can't show a split of a stock no longer held). Asked for the whole US market by
 * date, never by ticker, so Massive still doesn't learn what the user traded; the answer is filtered here. On every
 * Stocks plan; the free one reaches back two years. Twelve Data's `/splits` is not on its free plan, so it isn't used.
 * At most once a New York day, only with the user's consent and Massive key (Experimental network page).
 */

const SPLITS_PATH = '/stocks/v1/splits';
const PAGE_LIMIT = '5000';
/** A guard against a `next_url` loop; two years of US splits fit in one page. */
const MAX_PAGES = 5;
/** The free plan's two years, with a margin. */
const MAX_AGE_DAYS = 700;
const DAY_MS = 86_400_000;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

const pageSchema = z.object({
  results: z
    .array(
      z.object({
        ticker: z.string(),
        execution_date: z.string().regex(ISO),
        split_from: z.number().positive(),
        split_to: z.number().positive(),
      }),
    )
    .optional(),
  next_url: z.string().optional(),
});

/** BRK.B, BRK-B and BRK/B are one stock: compare without punctuation, keep the user's own spelling. */
const tickerKey = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** Whole-number ratio from Massive's numbers (3-for-2 can come as 1 : 1.5); null when it isn't a split. */
export function wholeRatio(from: number, to: number): { from: number; to: number } | null {
  const scale = 10 ** 6;
  const f = Math.round(from * scale);
  const t = Math.round(to * scale);
  if (f <= 0 || t <= 0 || f === t) return null;
  const g = gcd(f, t);
  return { from: f / g, to: t / g };
}

export interface SplitsPage {
  splits: StockSplit[];
  next: string | null;
}

export function parseSplitsPage(httpStatus: number, body: unknown, symbols: ReadonlySet<string>): SplitsPage {
  if (httpStatus === 401) throw new BulkError('KEY', 'Massive key refused');
  if (httpStatus === 429) throw new BulkError('LIMIT', 'Massive quota reached');
  if (httpStatus === 403) throw new BulkError('UNAVAILABLE', 'Not on this plan');
  const ok = pageSchema.safeParse(body);
  if (httpStatus !== 200 || !ok.success) throw new BulkError('BAD_RESPONSE', `HTTP ${httpStatus}`);
  const splits: StockSplit[] = [];
  const mine = new Map<string, string>();
  for (const sym of symbols) mine.set(tickerKey(sym), sym);
  for (const r of ok.data.results ?? []) {
    const symbol = symbols.has(r.ticker) ? r.ticker : mine.get(tickerKey(r.ticker));
    if (!symbol) continue;
    const ratio = wholeRatio(r.split_from, r.split_to);
    if (!ratio) continue;
    const s = { symbol, date: r.execution_date, ...ratio };
    splits.push({ ...s, id: splitId(s), source: 'massive' });
  }
  return { splits, next: ok.data.next_url ?? null };
}

/** A `next_url` is followed only on Massive itself, with the key put back if the link left it out. */
export function nextPageUrl(next: string, apiKey: string): URL | null {
  let url: URL;
  try {
    url = new URL(next, MASSIVE_ORIGIN);
  } catch {
    return null;
  }
  if (url.origin !== MASSIVE_ORIGIN) return null;
  if (!url.searchParams.has('apiKey')) url.searchParams.set('apiKey', apiKey);
  return url;
}

export interface SplitsOptions {
  apiKey: string;
  since: ISODate;
  symbols: ReadonlySet<string>;
  signal?: AbortSignal;
}

async function getPage(url: URL, o: SplitsOptions): Promise<SplitsPage> {
  await massiveSlot(o.signal);
  if (isOffline()) throw new BulkError('NETWORK', 'Offline');
  const guard = guardSignal(o.signal);
  try {
    const res = await fetch(url, { signal: guard.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    return parseSplitsPage(res.status, await res.json(), o.symbols);
  } catch (e) {
    if (e instanceof BulkError || o.signal?.aborted) throw e;
    if (guard.timedOut()) throw new BulkError('TIMEOUT', 'Timed out');
    throw new BulkError('NETWORK', e instanceof Error ? e.message : 'Network error');
  } finally {
    guard.release();
  }
}

/** Every forward and reverse split since `since` among `symbols`. */
export async function fetchSplits(o: SplitsOptions): Promise<StockSplit[]> {
  const first = new URL(SPLITS_PATH, MASSIVE_ORIGIN);
  first.search = new URLSearchParams({
    'execution_date.gte': o.since,
    'adjustment_type.any_of': 'forward_split,reverse_split',
    limit: PAGE_LIMIT,
    apiKey: o.apiKey,
  }).toString();
  const out: StockSplit[] = [];
  let url: URL | null = first;
  for (let page = 0; url && page < MAX_PAGES; page++) {
    const got: SplitsPage = await getPage(url, o);
    out.push(...got.splits);
    url = got.next ? nextPageUrl(got.next, o.apiKey) : null;
  }
  return out;
}

const addDays = (date: ISODate, n: number): ISODate =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** US stock symbols the user traded (counted rows only), and the first trade day. */
export function splitWants(
  txs: readonly Transaction[],
  /** Stocks only a monthly statement shows (no note was imported for them), with the first statement day. */
  statementOnly: ReadonlyMap<string, ISODate> = new Map(),
): { symbols: Set<string>; first: ISODate } | null {
  const symbols = new Set<string>();
  let first: ISODate | null = null;
  for (const [symbol, day] of statementOnly) {
    symbols.add(symbol);
    if (!first || day < first) first = day;
  }
  for (const t of txs) {
    if (t.excludedReason || t.market !== 'OFFSHORE' || t.option) continue;
    symbols.add(t.symbol);
    if (!first || t.tradeDate < first) first = t.tradeDate;
  }
  return first ? { symbols, first } : null;
}

export type SplitRefresh = 'skipped' | 'updated' | 'failed';

export interface RefreshDeps {
  consent: boolean;
  apiKey: string;
  todayNY: ISODate;
  fetch: (o: SplitsOptions) => Promise<StockSplit[]>;
}

const defaultDeps = (): RefreshDeps => ({
  consent: readConsent(),
  apiKey: readMassiveKey(),
  todayNY: newYorkDate(),
  fetch: fetchSplits,
});

/**
 * Fetches the splits of the traded symbols once a New York day (again when a new symbol appears) and stores them; a
 * failure keeps what was stored
 * and is tried again on the next visit.
 */
export async function refreshSplits(
  db: EmidDB,
  txs: readonly Transaction[],
  deps: RefreshDeps = defaultDeps(),
  signal?: AbortSignal,
): Promise<SplitRefresh> {
  if (!deps.consent || !deps.apiKey.trim()) return 'skipped';
  const wants = splitWants(txs, await readStatementSymbols(db));
  if (!wants) return 'skipped';
  const stored = await readFetchedSplits(db);
  const since = sinceOf(wants.first, deps.todayNY);
  // An older first trade (older notes imported later) needs the earlier splits too: no stored `since` fetches again.
  if (
    stored?.fetchedOn === deps.todayNY &&
    stored.since !== undefined &&
    stored.since <= since &&
    [...wants.symbols].every((s) => stored.symbols.includes(s))
  ) {
    return 'skipped';
  }
  try {
    await storeSplits(db, wants, stored, deps, signal);
    return 'updated';
  } catch (e) {
    if (signal?.aborted) throw e;
    // A wrong key or the plan's limit will not fix itself: remember it, so the Dashboard can say so.
    if (e instanceof BulkError && (e.kind === 'KEY' || e.kind === 'LIMIT' || e.kind === 'UNAVAILABLE')) {
      await writeFetchError(db, e.kind).catch(() => undefined);
    }
    return 'failed';
  }
}

/** The oldest day the free plan reaches back to, from `todayNY`. */
export const oldestSplitDay = (todayNY: ISODate): ISODate => addDays(todayNY, -MAX_AGE_DAYS);

/** The day to ask from: the first trade, but never before the plan's reach. */
const sinceOf = (first: ISODate, todayNY: ISODate): ISODate => {
  const oldest = oldestSplitDay(todayNY);
  return first > oldest ? first : oldest;
};

async function storeSplits(
  db: EmidDB,
  wants: { symbols: Set<string>; first: ISODate },
  stored: Awaited<ReturnType<typeof readFetchedSplits>>,
  deps: RefreshDeps,
  signal?: AbortSignal,
): Promise<StockSplit[]> {
  const since = sinceOf(wants.first, deps.todayNY);
  const splits = await deps.fetch({ apiKey: deps.apiKey.trim(), since, symbols: wants.symbols, signal });
  // Splits older than the plan reaches stay as they were fetched before.
  const kept = (stored?.splits ?? []).filter((s) => s.date < since && wants.symbols.has(s.symbol));
  await writeFetchedSplits(db, {
    fetchedOn: deps.todayNY,
    symbols: [...wants.symbols].sort(),
    since,
    splits: [...kept, ...splits],
  });
  await clearFetchError(db);
  // Massive is trusted: what it reports is saved as the user's answers at once, so every page uses it.
  await applyTrustedSplits(db);
  return splits;
}

/**
 * Fetches now, even if already done today, and says what went wrong (a wrong key, the plan's limit) instead of hiding it.
 * One request for the whole US market, so which stocks the user holds never leaves the browser. Returns the splits of
 * the traded symbols since the plan's reach.
 */
export async function fetchSplitsNow(
  db: EmidDB,
  txs: readonly Transaction[],
  apiKey: string,
  signal?: AbortSignal,
): Promise<StockSplit[]> {
  const wants = splitWants(txs, await readStatementSymbols(db));
  if (!wants) return [];
  const deps: RefreshDeps = { consent: true, apiKey, todayNY: newYorkDate(), fetch: fetchSplits };
  return storeSplits(db, wants, await readFetchedSplits(db), deps, signal);
}
