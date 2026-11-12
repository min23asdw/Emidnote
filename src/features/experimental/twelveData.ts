import { z } from 'zod';
import type { ISODate } from '@/domain/types';
import { readPref, writePref } from '@/lib/safeStorage';
import { mondayOf } from '@/domain/performance';
import { clearPrices, readSeries, writeSeries, type PriceSeriesRow } from './priceStore';

/**
 * Weekly closes from Twelve Data, the only network use in EmidNote (Experimental network page, opt-in). Twelve Data
 * answers browsers (CORS `*`) where Yahoo does not, and its free key allows 8 symbols a minute and 800 a day.
 * One request per symbol covers its whole history (`interval=1week`). Closes are kept in IndexedDB for good
 * (`priceStore`); later runs only ask for the weeks since the last one, at most once a day, and never again for a
 * ticker sold before the weeks already stored, or one the provider doesn't have.
 */

export const TWELVE_DATA_ORIGIN = 'https://api.twelvedata.com';
export const PER_MINUTE = 8;
const MINUTE_MS = 60_000;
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
    readonly kind: 'KEY' | 'LIMIT' | 'NOT_FOUND' | 'NETWORK' | 'BAD_RESPONSE',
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

const seriesKey = (symbol: string, adjust: Adjust) => `${symbol}|${adjust}`;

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

/** Whether `weeklyCloses` with these options would send a request (the store doesn't cover what is needed). */
export async function needsRequest(
  symbol: string,
  o: Pick<FetchOptions, 'from' | 'needUntil' | 'today' | 'adjust'>,
): Promise<boolean> {
  const stored = await readSeries(seriesKey(symbol, o.adjust));
  return planFetch(stored, o.from, o.needUntil, o.today).kind === 'fetch';
}

/** Stored rows before `start`, then the fresh ones (the newest stored week is replaced by its final close). */
export function mergeRows(old: WeeklyRows, fresh: WeeklyRows, start: ISODate): WeeklyRows {
  return [...old.filter(([d]) => d < start), ...fresh];
}

export async function clearPriceCache(): Promise<void> {
  await clearPrices();
}

/** Requests sent in the last minute; the free plan refuses the 9th. */
let sent: number[] = [];
const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const onAbort = () => {
      clearTimeout(id);
      reject(signal!.reason);
    };
    const id = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });

async function slot(signal?: AbortSignal, onWait?: (ms: number) => void): Promise<void> {
  for (;;) {
    signal?.throwIfAborted();
    const now = Date.now();
    sent = sent.filter((t) => now - t < MINUTE_MS);
    if (sent.length < PER_MINUTE) {
      sent = [...sent, now];
      return;
    }
    const ms = MINUTE_MS - (now - sent[0]!) + 250;
    onWait?.(ms);
    await wait(ms, signal);
  }
}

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
  /** Use only what is stored, never the network (drawing the page on arrival). */
  storedOnly?: boolean;
}

async function request(symbol: string, start: ISODate, o: FetchOptions): Promise<WeeklyRows> {
  await slot(o.signal, o.onWait);
  o.onRequest?.();
  const url = new URL('/time_series', TWELVE_DATA_ORIGIN);
  url.search = new URLSearchParams({
    symbol,
    interval: '1week',
    start_date: start,
    outputsize: '5000',
    order: 'asc',
    adjust: o.adjust,
    apikey: o.apiKey,
  }).toString();
  let body: unknown;
  try {
    const res = await fetch(url, { signal: o.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    body = await res.json();
  } catch (e) {
    if (o.signal?.aborted) throw e;
    throw new PriceError('NETWORK', e instanceof Error ? e.message : 'Network error');
  }
  return parseResponse(body);
}

/**
 * Weekly closes (Monday-dated) of one symbol from `from`: what is stored, plus at most one request for what is
 * missing. Throws NOT_FOUND for a symbol the provider doesn't have (remembered, not asked again).
 */
export async function weeklyCloses(symbol: string, o: FetchOptions): Promise<WeeklyRows> {
  const key = seriesKey(symbol, o.adjust);
  const stored = await readSeries(key);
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
    fresh = await request(symbol, plan.start, o);
  } catch (e) {
    if (e instanceof PriceError && e.kind === 'NOT_FOUND') {
      await writeSeries({ key, from: o.from, fetchedOn: o.today, rows: [], missing: true });
    }
    throw e;
  }
  const rows = stored && plan.start !== o.from ? mergeRows(stored.rows, fresh, plan.start) : fresh;
  await writeSeries({ key, from: stored && plan.start !== o.from ? stored.from : o.from, fetchedOn: o.today, rows });
  return rows;
}
