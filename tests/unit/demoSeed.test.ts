import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Transaction } from '@/domain/types';
import { DEMO_NOTES } from '@/features/demo/demoNotes';

const runImport = vi.fn();
vi.mock('@/features/import/importService', () => ({ runImport: (...a: unknown[]) => runImport(...a) }));

const SEED_KEY = 'demo.seed';

/** A fresh module each time: ensureDemo() keeps its promise per module instance (once per tab). */
async function load() {
  vi.resetModules();
  const seed = await import('@/features/demo/demoSeed');
  const { getDemoDb } = await import('@/db/dexie');
  return { ...seed, db: getDemoDb() };
}

/** What a complete import leaves: every row of the notes that are not misprinted (the misprint is held for Review). */
const EXPECTED = DEMO_NOTES.filter((n) => !n.misprint).reduce((s, n) => s + n.rows.length, 0);

const rowsOf = (n: number): Transaction[] =>
  Array.from(
    { length: n },
    (_, i) => ({ id: `demo-t${i}`, dedupeKey: `k${i}`, tradeKey: `t${i}`, documentId: 'd1' }) as unknown as Transaction,
  );

/** A runImport stand-in that stores `n` rows. */
const importing = (n: number) => async (d: { transactions: { bulkPut: (t: Transaction[]) => Promise<unknown> } }) => {
  await d.transactions.bulkPut(rowsOf(n));
};

describe('demo seed', () => {
  beforeEach(() => {
    runImport.mockReset();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), { status: 200 })),
    );
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    const { db } = await load();
    await Promise.all(db.tables.map((t) => t.clear()));
  });

  it('does not mark the demo ready when no note imported (a parse worker that failed)', async () => {
    runImport.mockResolvedValue(undefined);
    const { ensureDemo, db } = await load();
    await expect(ensureDemo()).rejects.toThrow('demo notes did not import');
    expect(await db.kv.get(SEED_KEY)).toBeUndefined();
  });

  it('seeds again when a tagged demo has no rows, and marks it ready once rows import', async () => {
    const first = await load();
    runImport.mockResolvedValue(undefined);
    await expect(first.ensureDemo()).rejects.toThrow();
    // An older build tagged an empty demo as current.
    const { ensureDemo, db } = await load();
    const tag = `2|${(await import('@/parsers/versions')).CLASSIFIER_VERSION}`;
    await db.kv.put({ key: SEED_KEY, value: tag });
    runImport.mockImplementation(importing(EXPECTED));
    await ensureDemo();
    expect(runImport).toHaveBeenCalledTimes(2);
    expect((await db.kv.get(SEED_KEY))?.value).toBe(tag);
    expect(await db.transactions.count()).toBe(EXPECTED);
  });

  it('treats a partial import (only some rows) as incomplete, and seeds again on the next visit', async () => {
    runImport.mockImplementation(importing(EXPECTED - 1));
    const first = await load();
    await expect(first.ensureDemo()).rejects.toThrow('demo notes did not import');
    expect(await first.db.kv.get(SEED_KEY)).toBeUndefined();
    // Even a tagged demo with too few rows is seeded again.
    const tag = `2|${(await import('@/parsers/versions')).CLASSIFIER_VERSION}`;
    await first.db.kv.put({ key: SEED_KEY, value: tag });
    runImport.mockImplementation(importing(EXPECTED));
    await (await load()).ensureDemo();
    expect(runImport).toHaveBeenCalledTimes(2);
    expect(await first.db.transactions.count()).toBe(EXPECTED);
  });

  it('leaves a current demo with rows alone', async () => {
    runImport.mockImplementation(importing(EXPECTED));
    await (await load()).ensureDemo();
    const { ensureDemo } = await load();
    await ensureDemo();
    expect(runImport).toHaveBeenCalledTimes(1);
  });
});
