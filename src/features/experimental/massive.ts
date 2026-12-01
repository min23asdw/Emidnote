import { z } from 'zod';
import type { ISODate } from '@/domain/types';
import { mondayOf } from '@/domain/performance';
import { readPref, writePref } from '@/lib/safeStorage';
import { perMinuteLimiter } from './rateLimit';
import { guardSignal } from './fetchGuard';
import type { WeeklyRows } from './twelveData';

/**
 * Massive (formerly Polygon.io) grouped daily bars: one request answers the close of every US stock and ETF on one
 * day, so an update costs one request per missing week instead of one per ticker (user feedback: an update of 38
 * tickers still took minutes on Twelve Data's 8 a minute). Optional, with the user's own free key: the free plan
 * allows 5 requests a minute, end-of-day data only (never the current New York day) and two years back. It is sent
 * a date and the key, never a ticker, so it doesn't learn what the user holds. Answers browsers (CORS), checked
 * Nov 2026. First fetches, USD/THB, the split-adjusted benchmarks and anything it lacks stay on Twelve Data.
 */

export const MASSIVE_ORIGIN = 'https://api.massive.com';
export const MASSIVE_PER_MINUTE = 5;
const KEY_PREF = 'emidnote.experimental.massiveKey';
/** The free plan reaches back two years; a margin keeps the oldest week inside it. */
const MAX_AGE_DAYS = 700;
const DAY_MS = 86_400_000;

export const readMassiveKey = (): string => readPref<string>(KEY_PREF, '');
export const writeMassiveKey = (key: string): void => writePref(KEY_PREF, key.trim());

export type BulkErrorKind = 'KEY' | 'LIMIT' | 'NETWORK' | 'BAD_RESPONSE' | 'UNAVAILABLE' | 'TIMEOUT';

export class BulkError extends Error {
  constructor(
    readonly kind: BulkErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'BulkError';
  }
}

const groupedSchema = z.object({
  results: z.array(z.object({ T: z.string(), c: z.number() })).optional(),
});

/** Close per ticker from a grouped-daily answer; empty on a day the market was shut. */
export function parseGrouped(httpStatus: number, body: unknown): Map<string, number> {
  if (httpStatus === 401) throw new BulkError('KEY', 'Massive key refused');
  if (httpStatus === 429) throw new BulkError('LIMIT', 'Massive quota reached');
  // 403: a day the plan doesn't cover (too old, or today in New York).
  if (httpStatus === 403) throw new BulkError('UNAVAILABLE', 'Day not on this plan');
  const ok = groupedSchema.safeParse(body);
  if (httpStatus !== 200 || !ok.success) throw new BulkError('BAD_RESPONSE', `HTTP ${httpStatus}`);
  return new Map((ok.data.results ?? []).filter((r) => Number.isFinite(r.c) && r.c > 0).map((r) => [r.T, r.c]));
}

const addDays = (date: ISODate, n: number): ISODate =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** The calendar day in New York: the free plan serves a day only once it is over there. */
export const newYorkDate = (now = new Date()): ISODate =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(now);

/** Days of the week starting `monday` that could hold its close, newest first: Friday back to Monday, before `todayNY`. */
export function closeDays(monday: ISODate, todayNY: ISODate): ISODate[] {
  return [4, 3, 2, 1, 0].map((n) => addDays(monday, n)).filter((d) => d < todayNY);
}

/** Whether every week from `start` is young enough for the free plan. */
export const withinPlan = (start: ISODate, todayNY: ISODate): boolean => start >= addDays(todayNY, -MAX_AGE_DAYS);

/** Shared by every Massive request (prices and splits), so together they stay inside the free 5 a minute. */
export const massiveSlot = perMinuteLimiter(MASSIVE_PER_MINUTE);

export interface BulkOptions {
  apiKey: string;
  todayNY: ISODate;
  signal?: AbortSignal;
  onWait?: (ms: number) => void;
  /** Called as each request goes out, with the day asked for. */
  onRequest?: (day: ISODate) => void;
}

async function grouped(day: ISODate, o: BulkOptions): Promise<Map<string, number>> {
  await massiveSlot(o.signal, o.onWait);
  o.onRequest?.(day);
  const url = new URL(`/v2/aggs/grouped/locale/us/market/stocks/${day}`, MASSIVE_ORIGIN);
  // Raw closes, like Twelve Data's adjust=none: units carry the splits.
  url.search = new URLSearchParams({ adjusted: 'false', apiKey: o.apiKey }).toString();
  let res: Response;
  let body: unknown;
  const guard = guardSignal(o.signal);
  try {
    res = await fetch(url, { signal: guard.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    body = await res.json();
  } catch (e) {
    if (o.signal?.aborted) throw e;
    if (guard.timedOut()) throw new BulkError('TIMEOUT', 'Timed out');
    throw new BulkError('NETWORK', e instanceof Error ? e.message : 'Network error');
  } finally {
    guard.release();
  }
  return parseGrouped(res.status, body);
}

/** The week's last close: its newest trading day the plan serves (a Friday holiday falls back to Thursday). */
async function weekClose(monday: ISODate, o: BulkOptions): Promise<Map<string, number> | null> {
  for (const day of closeDays(monday, o.todayNY)) {
    const closes = await grouped(day, o);
    if (closes.size) return closes;
  }
  return null;
}

export interface BulkWant {
  symbol: string;
  /** First Monday wanted (the newest stored week, whose close may have been mid-week). */
  start: ISODate;
  /** Last Monday wanted. */
  through: ISODate;
}

/** Every Monday some want needs, oldest first; a gap between wants costs no request. */
export function bulkWeeks(wants: readonly BulkWant[]): ISODate[] {
  const weeks = new Set<ISODate>();
  for (const w of wants) {
    for (let d = mondayOf(w.start); d <= w.through; d = addDays(d, 7)) weeks.add(d);
  }
  return [...weeks].sort();
}

/**
 * Monday-dated closes for each wanted ticker, one grouped request per week. A ticker missing from any week it needs
 * (OTC, renamed, not traded) is left out of the answer, for Twelve Data to fetch instead. A week with no trading day
 * served yet (this week, on a Monday) simply has no row, as with Twelve Data.
 */
export async function bulkWeekly(wants: readonly BulkWant[], o: BulkOptions): Promise<Map<string, WeeklyRows>> {
  const weeks = new Map<ISODate, Map<string, number> | null>();
  for (const monday of bulkWeeks(wants)) weeks.set(monday, await weekClose(monday, o));
  const out = new Map<string, WeeklyRows>();
  for (const w of wants) {
    const rows: WeeklyRows = [];
    let complete = true;
    for (const [monday, closes] of weeks) {
      if (monday < w.start || monday > w.through || !closes) continue;
      const close = closes.get(w.symbol);
      if (close === undefined) {
        complete = false;
        break;
      }
      rows.push([monday, close]);
    }
    if (complete && rows.length) out.set(w.symbol, rows);
  }
  return out;
}
