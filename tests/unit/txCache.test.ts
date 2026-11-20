import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDemoDb, getRealDb } from '@/db/dexie';
import { setVaultKeys } from '@/db/vault';
import type { Transaction } from '@/domain/types';

vi.mock('@/export/txRows', () => ({ buildTxRows: (t: Transaction[]) => t.map((x) => ({ id: x.id })) }));

import { cachedTx, clearTxCache, loadTx } from '@/features/transactions/txCache';

const tx = (id: string) => ({ id, dedupeKey: id, tradeKey: id, documentId: 'd' }) as unknown as Transaction;
/** Dexie announces a commit to the cache a moment after the write resolves. */
const settle = () => new Promise((r) => setTimeout(r, 20));

describe('tx cache', () => {
  beforeEach(async () => {
    setVaultKeys(null);
    clearTxCache();
    await getRealDb().transactions.clear();
    await getDemoDb().transactions.clear();
    await settle();
  });

  it('returns the last result for the same database', async () => {
    await getRealDb().transactions.put(tx('a'));
    await settle();
    await loadTx(getRealDb());
    expect(cachedTx(getRealDb().name)?.rows).toEqual([{ id: 'a' }]);
  });

  it('never shares an entry between the user and the demo database, in either direction', async () => {
    await getRealDb().transactions.put(tx('real'));
    await getDemoDb().transactions.put(tx('demo'));
    await settle();
    await loadTx(getRealDb());
    expect(cachedTx(getDemoDb().name)).toBeUndefined();
    await loadTx(getDemoDb());
    expect(cachedTx(getDemoDb().name)?.rows).toEqual([{ id: 'demo' }]);
    // One entry only: the demo read replaced the user's.
    expect(cachedTx(getRealDb().name)).toBeUndefined();
  });

  it('drops the entry on any write (import, edit, delete), so the next read is fresh', async () => {
    await getRealDb().transactions.put(tx('a'));
    await settle();
    await loadTx(getRealDb());
    await getRealDb().transactions.put(tx('b'));
    await settle();
    expect(cachedTx(getRealDb().name)).toBeUndefined();
    expect((await loadTx(getRealDb())).rows).toHaveLength(2);
    await getRealDb().transactions.delete('a');
    await settle();
    expect(cachedTx(getRealDb().name)).toBeUndefined();
    expect((await loadTx(getRealDb())).rows).toEqual([{ id: 'b' }]);
  });

  it('is not served after the vault keys change (lock or unlock)', async () => {
    await getRealDb().transactions.put(tx('a'));
    await settle();
    await loadTx(getRealDb());
    setVaultKeys({ record: new Uint8Array(32) });
    expect(cachedTx(getRealDb().name)).toBeUndefined();
  });

  it('does not keep a read that a write overtook', async () => {
    await getRealDb().transactions.put(tx('a'));
    await settle();
    const reading = loadTx(getRealDb());
    await getRealDb().transactions.put(tx('b'));
    await reading;
    await settle();
    expect(cachedTx(getRealDb().name)).toBeUndefined();
  });
});
