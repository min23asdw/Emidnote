import { z } from 'zod';
import type { EmidDB } from '@/db/dexie';
import type { ISODate } from '@/domain/types';
import { mergeSplits, splitId, type SplitSource, type StockSplit } from '@/domain/stockSplits';

/** Kept in kv, so backups carry them. */
export const MANUAL_SPLITS_KEY = 'stockSplits.manual';
export const FETCHED_SPLITS_KEY = 'stockSplits.fetched';
/** Answers the app saved from Massive data that the user has not been told about yet (the Dashboard pop-up). */
export const AUTO_NEW_KEY = 'stockSplits.autoNew';

export async function readAutoNew(db: EmidDB): Promise<string[]> {
  const v = (await db.kv.get(AUTO_NEW_KEY))?.value;
  return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [];
}

export async function addAutoNew(db: EmidDB, ids: readonly string[]): Promise<void> {
  const cur = await readAutoNew(db);
  await db.kv.put({ key: AUTO_NEW_KEY, value: [...new Set([...cur, ...ids])] });
}

export async function clearAutoNew(db: EmidDB): Promise<void> {
  await db.kv.delete(AUTO_NEW_KEY);
}

/** Why the last automatic Massive fetch failed in a way only the user can fix (key refused, plan limit), or absent. */
export const FETCH_ERROR_KEY = 'stockSplits.fetchError';
export type FetchError = 'KEY' | 'LIMIT' | 'UNAVAILABLE';
const FETCH_ERRORS: readonly unknown[] = ['KEY', 'LIMIT', 'UNAVAILABLE'];

export async function readFetchError(db: EmidDB): Promise<FetchError | null> {
  const v = (await db.kv.get(FETCH_ERROR_KEY))?.value;
  return FETCH_ERRORS.includes(v) ? (v as FetchError) : null;
}

export async function writeFetchError(db: EmidDB, kind: FetchError): Promise<void> {
  await db.kv.put({ key: FETCH_ERROR_KEY, value: kind });
}

export async function clearFetchError(db: EmidDB): Promise<void> {
  await db.kv.delete(FETCH_ERROR_KEY);
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const ratio = z.number().int().min(1).max(100_000);

export const splitInputSchema = z
  .object({
    symbol: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9][A-Z0-9.-]{0,14}$/),
    date: z.string().regex(ISO),
    from: ratio,
    to: ratio,
  })
  .refine((s) => s.from !== s.to, { message: 'from and to must differ' });

export type SplitInput = z.input<typeof splitInputSchema>;

export interface FetchedSplits {
  /** New York day of the last successful fetch. */
  fetchedOn: ISODate;
  /** The symbols that fetch looked for; a new one fetches again the same day. */
  symbols: string[];
  /** The first day that fetch asked for; an earlier first trade (older notes imported later) fetches again. */
  since?: ISODate;
  splits: StockSplit[];
}

const toSplit = (v: unknown, source: SplitSource): StockSplit | null => {
  const ok = splitInputSchema.safeParse(v);
  return ok.success ? { ...ok.data, id: splitId(ok.data), source } : null;
};

const splitsOf = (v: unknown, source: SplitSource): StockSplit[] =>
  Array.isArray(v) ? v.map((s) => toSplit(s, source)).filter((s): s is StockSplit => s !== null) : [];

/** The user's entries; malformed rows (kv is untyped, backups can be edited) are dropped. */
export async function readManualSplits(db: EmidDB): Promise<StockSplit[]> {
  return splitsOf((await db.kv.get(MANUAL_SPLITS_KEY))?.value, 'manual');
}

export async function readFetchedSplits(db: EmidDB): Promise<FetchedSplits | null> {
  const v = (await db.kv.get(FETCHED_SPLITS_KEY))?.value as Partial<FetchedSplits> | undefined;
  if (!v || typeof v !== 'object' || typeof v.fetchedOn !== 'string' || !ISO.test(v.fetchedOn)) return null;
  const symbols = Array.isArray(v.symbols) ? v.symbols.filter((s): s is string => typeof s === 'string') : [];
  return {
    fetchedOn: v.fetchedOn,
    symbols,
    ...(typeof v.since === 'string' && ISO.test(v.since) ? { since: v.since } : {}),
    splits: splitsOf(v.splits, 'massive'),
  };
}

/** Everything to show: the user's entries over the fetched ones. */
export async function readAllSplits(db: EmidDB): Promise<StockSplit[]> {
  const [manual, fetched] = await Promise.all([readManualSplits(db), readFetchedSplits(db)]);
  return mergeSplits(manual, fetched?.splits ?? []);
}

/** Adds (or replaces, same symbol and day) one entry. Throws a ZodError on invalid input. */
export async function addManualSplit(db: EmidDB, input: SplitInput): Promise<StockSplit> {
  const parsed = splitInputSchema.parse(input);
  const split: StockSplit = { ...parsed, id: splitId(parsed), source: 'manual' };
  await db.transaction('rw', db.kv, async () => {
    const kept = (await readManualSplits(db)).filter((s) => !(s.symbol === split.symbol && s.date === split.date));
    await db.kv.put({ key: MANUAL_SPLITS_KEY, value: [...kept, split].map(stripped) });
  });
  return split;
}

export async function removeManualSplit(db: EmidDB, id: string): Promise<void> {
  await db.transaction('rw', db.kv, async () => {
    const kept = (await readManualSplits(db)).filter((s) => s.id !== id);
    await db.kv.put({ key: MANUAL_SPLITS_KEY, value: kept.map(stripped) });
  });
}

export async function writeFetchedSplits(db: EmidDB, value: FetchedSplits): Promise<void> {
  await db.kv.put({ key: FETCHED_SPLITS_KEY, value: { ...value, splits: value.splits.map(stripped) } });
}

/** What is stored: id and source are derived on read. */
const stripped = ({ symbol, date, from, to }: StockSplit) => ({ symbol, date, from, to });
