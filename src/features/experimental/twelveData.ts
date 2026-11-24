import { z } from 'zod';
import type { ISODate } from '@/domain/types';
import { readPref, writePref } from '@/lib/safeStorage';
import { mondayOf } from '@/domain/performance';
import { perMinuteLimiter } from './rateLimit';
import { guardSignal, isOffline } from './fetchGuard';
import { exchangeParam, seriesKey } from './priceKey';
import { clearPrices, readSeriesMany, writeSeries, type PriceSeriesRow } from './priceStore';

/**
 * Weekly closes from Twelve Data, the only network use in EmidNote (Experimental network page, opt-in). Twelve Data
 * answers browsers (CORS `*`) where Yahoo does not, and its free key allows 8 symbols a minute and 800 a day.
 * One request per symbol covers its whole history (`interval=1week`). Closes are kept in IndexedDB for good
 * (`priceStore`); later runs only ask for the weeks since the last one, at most once a day, and never again for a
 * ticker sold before the weeks already stored, or one the provider doesn't have.
 */

export const TWELVE_DATA_ORIGIN = 'https://api.twelvedata.com';
export const PER_MINUTE = 8;
const KEY_PREF = 'emidnote.experimental.twelveDataKey';

export type Adjust = 'none' | 'splits';
export type WeeklyRows = [ISODate, number][];

const okSchema = z.object({
  status: z.literal('ok'),
  values: z.array(z.object({ datetime: z.string().regex(/^\d{4}-\d{2}-\d{2}/), close: z.string() })),
});
const errorSchema = z.object({ status: z.literal('error'), code: z.number(), message: z.string() });

export class PriceError extends Error {
  constructor(
    readonly kind: 'KEY' | 'LIMIT' | 'NOT_FOUND' | 'NETWORK' | 'BAD_RESPONSE' | 'TIMEOUT' | 'OFFLINE',
    message: string,
  ) {
    super(message);
    this.name = 'PriceError';
  }
}

export const readApiKey = (): string => readPref<string>(KEY_PREF, '');
export const writeApiKey = (key: string): void => writePref(KEY_PREF, key.trim());
/** The consent box stays ticked until the user unticks it (Wipe all clears it with the rest of localStorage). */
const CONSENT_PREF = 'emidnote.experimental.consent';
export const readConsent = (): boolean => readPref<boolean>(CONSENT_PREF, false) === true;
export const writeConsent = (agreed: boolean): void => writePref(CONSENT_PREF, agreed);

export { exchangeParam, seriesKey };

interface Source {
  key: string;
  stored: PriceSeriesRow | undefined;
  /** The exchange this series was asked with; undefined for a ticker-only one. */
  exchange: string | undefined;
  /** The provider refused the exchange, so the ticker-only series stands in. */
  fallback: boolean;
}

/**
 * Which stored series answers for a ticker on an exchange: the exchange's own; the ticker-only one when the
 * exchange was refused before (fallback) or when it was stored before exchanges were sent (kept, not fetched
 * again); else the exchange's, still to fetch.
 */
async function resolve(symbol: string, adjust: Adjust, exchange: string | undefined): Promise<Source> {
  const plainKey = seriesKey(symbol, adjust);
  if (!exchange) return { key: plainKey, stored: (await readSeriesMany([plainKey]))[0], exchange, fallback: false };
  const exKey = seriesKey(symbol, adjust, exchange);
  const [ex, plain] = await readSeriesMany([exKey, plainKey]);
  if (ex?.missing) return { key: plainKey, stored: plain, exchange: undefined, fallback: true };
  if (!ex && plain && !plain.missing) return { key: plainKey, stored: plain, exchange: undefined, fallback: false };
  return { key: exKey, stored: ex, exchange, fallback: false };
}

export type FetchPlan = { kind: 'stored' } | { kind: 'fetch'; start: ISODate };

/**
 * What a stored series still needs. `needUntil` is the last day the ticker is wanted (today while held, else the day
 * it was sold out). The newest weekly close changes until its week ends, so a week still running is asked for at
 * most once a day, from the newest stored week on.
 */
export function planFetch(
  stored: Pick<PriceSeriesRow, 'from' | 'fetchedOn' | 'rows' | 'missing'> | undefined,
  from: ISODate,
  needUntil: ISODate,
  today: ISODate,
): FetchPlan {
  if (!stored || stored.from > from) return { kind: 'fetch', start: from };
  if (stored.missing || stored.fetchedOn === today) return { kind: 'stored' };
  const last = stored.rows.at(-1)?.[0];
  if (!last) return { kind: 'fetch', start: from };
  // The last week needed has closed and is stored: nothing newer matters.
  if (last >= mondayOf(needUntil) && mondayOf(needUntil) < mondayOf(today)) return { kind: 'stored' };
  return { kind: 'fetch', start: last };
}

/**
 * What `weeklyCloses` with these options would ask for: null when the store covers it, else the first week to fetch
 * and whether that is an update of a stored series (rather than its whole history).
 */
export async function pendingFetch(
  symbol: string,
  o: Pick<FetchOptions, 'from' | 'needUntil' | 'today' | 'adjust' | 'exchange'>,
): Promise<{ start: ISODate; update: boolean; exchange: string | undefined } | null> {
  const { stored, exchange } = await resolve(symbol, o.adjust, o.exchange);
  const plan = planFetch(stored, o.from, o.needUntil, o.today);
  if (plan.kind === 'stored') return null;
  return { start: plan.start, update: !!stored?.rows.length && plan.start !== o.from, exchange };
}

/**
 * Rows from elsewhere (Massive) merged into a stored series by week, the fresh close winning; marked fetched today.
 * `from`, given for a first fetch, is the first week asked for; an update keeps the stored one.
 */
export async function storeWeeks(
  symbol: string,
  adjust: Adjust,
  fresh: WeeklyRows,
  today: ISODate,
  from?: ISODate,
  exchange?: string,
): Promise<WeeklyRows> {
  const key = seriesKey(symbol, adjust, exchange);
  const stored = (await readSeriesMany([key]))[0];
  const rows = [...new Map([...(stored?.rows ?? []), ...fresh])].sort((a, b) => a[0].localeCompare(b[0]));
  await writeSeries({ key, from: from ?? stored?.from ?? fresh[0]![0], fetchedOn: today, rows });
  return rows;
}

/** Stored rows before `start`, then the fresh ones (the newest stored week is replaced by its final close). */
export function mergeRows(old: WeeklyRows, fresh: WeeklyRows, start: ISODate): WeeklyRows {
  return [...old.filter(([d]) => d < start), ...fresh];
}

export async function clearPriceCache(): Promise<void> {
  await clearPrices();
}

/** The free plan refuses the 9th request in a minute. */
const slot = perMinuteLimiter(PER_MINUTE);

export function parseResponse(body: unknown): WeeklyRows {
  const ok = okSchema.safeParse(body);
  if (ok.success) {
    return ok.data.values
      .map((v): [ISODate, number] => [v.datetime.slice(0, 10), Number(v.close)])
      .filter(([, c]) => Number.isFinite(c) && c > 0)
      .sort((a, b) => a[0].localeCompare(b[0]));
  }
  const err = errorSchema.safeParse(body);
  if (!err.success) throw new PriceError('BAD_RESPONSE', 'Unexpected response');
  const { code, message } = err.data;
  if (code === 401) throw new PriceError('KEY', message);
  if (code === 429) throw new PriceError('LIMIT', message);
  // 403: this symbol needs a paid plan. Like an unknown symbol, it is valued at own trade prices instead.
  if (code === 400 || code === 403 || code === 404) throw new PriceError('NOT_FOUND', message);
  throw new PriceError('BAD_RESPONSE', message);
}

export interface FetchOptions {
  apiKey: string;
  from: ISODate;
  /** Last day this ticker is needed (see planFetch). */
  needUntil: ISODate;
  today: ISODate;
  adjust: Adjust;
  signal?: AbortSignal;
  /** Called when the per-minute limit makes the next request wait. */
  onWait?: (ms: number) => void;
  /** Called when a request is about to go out (the store didn't have it all). */
  onRequest?: () => void;
  /** Twelve Data's `exchange` (see exchangeParam); refused, the ticker alone is asked instead. */
  exchange?: string;
  /** Called when the answer is the ticker-only series because the provider refused the exchange. */
  onFallback?: () => void;
  /** Use only what is stored, never the network (drawing the page on arrival). */
  storedOnly?: boolean;
}

async function request(
  symbol: string,
  start: ISODate,
  exchange: string | undefined,
  o: FetchOptions,
): Promise<WeeklyRows> {
  await slot(o.signal, o.onWait);
  o.onRequest?.();
  const url = new URL('/time_series', TWELVE_DATA_ORIGIN);
  url.search = new URLSearchParams({
    symbol,
    ...(exchange ? { exchange } : {}),
    interval: '1week',
    start_date: start,
    outputsize: '5000',
    order: 'asc',
    adjust: o.adjust,
    apikey: o.apiKey,
  }).toString();
  if (isOffline()) throw new PriceError('OFFLINE', 'Offline');
  let body: unknown;
  const guard = guardSignal(o.signal);
  try {
    const res = await fetch(url, { signal: guard.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    body = await res.json();
  } catch (e) {
    if (o.signal?.aborted) throw e;
    if (guard.timedOut()) throw new PriceError('TIMEOUT', 'Timed out');
    throw new PriceError('NETWORK', e instanceof Error ? e.message : 'Network error');
  } finally {
    guard.release();
  }
  return parseResponse(body);
}

/**
 * Weekly closes (Monday-dated) of one symbol from `from`: what is stored, plus at most one request for what is
 * missing. Throws NOT_FOUND for a symbol the provider doesn't have (remembered, not asked again).
 */
export async function weeklyCloses(symbol: string, o: FetchOptions): Promise<WeeklyRows> {
  const { key, stored, exchange, fallback } = await resolve(symbol, o.adjust, o.exchange);
  if (fallback) o.onFallback?.();
  const plan = planFetch(stored, o.from, o.needUntil, o.today);
  if (o.storedOnly) {
    if (!stored || stored.missing || !stored.rows.length) throw new PriceError('NOT_FOUND', symbol);
    return stored.rows;
  }
  if (plan.kind === 'stored') {
    if (stored!.missing) throw new PriceError('NOT_FOUND', symbol);
    return stored!.rows;
  }
  let fresh: WeeklyRows;
  try {
    fresh = await request(symbol, plan.start, exchange, o);
  } catch (e) {
    if (e instanceof PriceError && e.kind === 'NOT_FOUND') {
      await writeSeries({ key, from: o.from, fetchedOn: o.today, rows: [], missing: true });
      // The exchange was refused: remembered above, so this asks for the ticker alone and reports the fallback.
      if (exchange) return weeklyCloses(symbol, o);
    }
    throw e;
  }
  const rows = stored && plan.start !== o.from ? mergeRows(stored.rows, fresh, plan.start) : fresh;
  await writeSeries({ key, from: stored && plan.start !== o.from ? stored.from : o.from, fetchedOn: o.today, rows });
  return rows;
}
