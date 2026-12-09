import Dexie, { type EntityTable } from 'dexie';
import type { ISODate } from '@/domain/types';

/**
 * Weekly closes fetched for the Experimental network page, kept for good in their own IndexedDB database. They are
 * public market data, so they stay out of the user's database (not in backups, not sealed by encryption at rest);
 * Wipe all deletes this database too.
 */

const PRICE_DB_NAME = 'emidnote-prices';

export interface PriceSeriesRow {
  /** `<symbol>|<adjust>`, or `<symbol>|<adjust>|<exchange>` (see priceKey) */
  key: string;
  /** The earliest week asked for: an older start needs a full fetch. */
  from: ISODate;
  /** UTC day of the last fetch. */
  fetchedOn: ISODate;
  /** [Monday, close], oldest first. */
  rows: [ISODate, number][];
  /** The provider has no such symbol (or not on the free plan): not asked again until the store is cleared. */
  missing?: true;
}

type PriceDB = Dexie & { series: EntityTable<PriceSeriesRow, 'key'> };

let db: PriceDB | undefined;
function priceDb(): PriceDB {
  if (!db) {
    db = new Dexie(PRICE_DB_NAME) as PriceDB;
    db.version(1).stores({ series: 'key' });
  }
  return db;
}

export async function readSeries(key: string): Promise<PriceSeriesRow | undefined> {
  try {
    return await priceDb().series.get(key);
  } catch {
    // IndexedDB unavailable (private mode on some browsers): fetch again instead.
    return undefined;
  }
}

/** Several series at once (one IndexedDB read); a missing key gives undefined. */
export async function readSeriesMany(keys: readonly string[]): Promise<(PriceSeriesRow | undefined)[]> {
  try {
    return await priceDb().series.bulkGet([...keys]);
  } catch {
    return keys.map(() => undefined);
  }
}

export async function writeSeries(row: PriceSeriesRow): Promise<void> {
  try {
    await priceDb().series.put(row);
  } catch {
    // Not stored: the next run fetches it again.
  }
}

/** How many series are stored (0: nothing to clear). */
export async function countPrices(): Promise<number> {
  return priceDb().series.count();
}

/** The newest fetch day of any stored series (null when none is stored or IndexedDB can't be read). */
export async function newestFetchDay(): Promise<ISODate | null> {
  try {
    let newest: ISODate | null = null;
    await priceDb().series.each((s) => {
      if (!s.missing && (newest === null || s.fetchedOn > newest)) newest = s.fetchedOn;
    });
    return newest;
  } catch {
    return null;
  }
}

export async function clearPrices(): Promise<void> {
  await priceDb().series.clear();
}

/** Wipe all: the whole database, closing it first so the delete isn't blocked by this tab. */
export async function deletePriceDb(): Promise<void> {
  db?.close();
  db = undefined;
  await Dexie.delete(PRICE_DB_NAME);
}
