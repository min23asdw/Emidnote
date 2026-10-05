import type { EmidDB } from './dexie';

/**
 * M9: a counter bumped after every import or re-read. Re-reading a stored statement replaces a document without
 * changing any row count, so the pages' cheap signatures (row counts) include this too. Kept apart from
 * repository.ts so the Dashboard's first paint doesn't load the parsers.
 */
export const DATA_REV_KEY = 'data.rev';

export async function readDataRev(db: EmidDB): Promise<number> {
  const v = Number((await db.kv.get(DATA_REV_KEY))?.value ?? 0);
  return Number.isFinite(v) ? v : 0;
}

export async function bumpDataRev(db: EmidDB): Promise<void> {
  await db.transaction('rw', db.kv, async () => {
    await db.kv.put({ key: DATA_REV_KEY, value: (await readDataRev(db)) + 1 });
  });
}
