import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDb, type EmidDB } from '@/db/dexie';
import type { Transaction } from '@/domain/types';
import type { StockSplit } from '@/domain/stockSplits';
import {
  addAutoNew,
  addManualSplit,
  clearAutoNew,
  readAutoNew,
  readFetchError,
  FETCHED_SPLITS_KEY,
  MANUAL_SPLITS_KEY,
  readAllSplits,
  readFetchedSplits,
  readManualSplits,
  removeManualSplit,
  writeFetchedSplits,
} from '@/features/transactions/splitStore';
import {
  nextPageUrl,
  parseSplitsPage,
  refreshSplits,
  splitWants,
  wholeRatio,
  type RefreshDeps,
} from '@/features/experimental/massiveSplits';
import { applyTrustedSplits } from '@/features/transactions/trustedSplits';
import { BulkError } from '@/features/experimental/massive';

let db: EmidDB;
let n = 0;
beforeEach(() => {
  db = openDb(`splits-${n++}`);
});
afterEach(async () => {
  await db.delete();
});

const sndk: StockSplit = {
  id: 'SNDK|2026-11-20|1:8',
  symbol: 'SNDK',
  date: '2026-11-20',
  from: 1,
  to: 8,
  source: 'massive',
};

const tx = (symbol: string, tradeDate: string, extra: Partial<Transaction> = {}): Transaction =>
  ({ symbol, tradeDate, market: 'OFFSHORE', ...extra }) as Transaction;

describe('manual splits', () => {
  it('adds, normalises the symbol, replaces the same day and removes', async () => {
    const a = await addManualSplit(db, { symbol: ' sndk ', date: '2026-11-20', from: 1, to: 10 });
    expect(a).toMatchObject({ symbol: 'SNDK', id: 'SNDK|2026-11-20|1:10', source: 'manual' });
    await addManualSplit(db, { symbol: 'SNDK', date: '2026-11-20', from: 1, to: 8 });
    expect((await readManualSplits(db)).map((s) => s.id)).toEqual(['SNDK|2026-11-20|1:8']);
    await removeManualSplit(db, 'SNDK|2026-11-20|1:8');
    expect(await readManualSplits(db)).toEqual([]);
  });

  it('rejects equal ratios, fractions and bad dates', async () => {
    await expect(addManualSplit(db, { symbol: 'A', date: '2026-01-01', from: 2, to: 2 })).rejects.toThrow();
    await expect(addManualSplit(db, { symbol: 'A', date: '2026-01-01', from: 1.5, to: 2 })).rejects.toThrow();
    await expect(addManualSplit(db, { symbol: 'A', date: '1/1/2026', from: 1, to: 2 })).rejects.toThrow();
  });

  it('drops malformed stored rows', async () => {
    await db.kv.put({ key: MANUAL_SPLITS_KEY, value: [{ symbol: 'A', date: 'x', from: 1, to: 2 }, 'junk'] });
    await db.kv.put({ key: FETCHED_SPLITS_KEY, value: { fetchedOn: 7 } });
    expect(await readManualSplits(db)).toEqual([]);
    expect(await readFetchedSplits(db)).toBeNull();
  });

  it('shows the user entry over a fetched one for the same day', async () => {
    await writeFetchedSplits(db, { fetchedOn: '2026-12-01', symbols: ['SNDK'], splits: [sndk] });
    await addManualSplit(db, { symbol: 'SNDK', date: '2026-11-20', from: 1, to: 10 });
    expect((await readAllSplits(db)).map((s) => s.id)).toEqual(['SNDK|2026-11-20|1:10']);
  });
});

describe('Massive splits parsing', () => {
  const body = {
    status: 'OK',
    results: [
      { ticker: 'SNDK', execution_date: '2026-11-20', split_from: 1, split_to: 8 },
      { ticker: 'OTHER', execution_date: '2026-11-20', split_from: 1, split_to: 2 },
      { ticker: 'REV', execution_date: '2026-06-01', split_from: 60, split_to: 1 },
      { ticker: 'FRAC', execution_date: '2026-06-01', split_from: 1, split_to: 1.5 },
    ],
    next_url: 'https://api.massive.com/stocks/v1/splits?cursor=abc',
  };

  it('keeps only the traded symbols and whole ratios', () => {
    const page = parseSplitsPage(200, body, new Set(['SNDK', 'REV', 'FRAC']));
    expect(page.splits.map((s) => `${s.symbol} ${s.from}:${s.to}`)).toEqual(['SNDK 1:8', 'REV 60:1', 'FRAC 2:3']);
    expect(page.next).toBe(body.next_url);
  });

  it('maps HTTP errors', () => {
    expect(() => parseSplitsPage(401, {}, new Set())).toThrow(BulkError);
    expect(() => parseSplitsPage(200, { results: 'x' }, new Set())).toThrow(/HTTP 200/);
  });

  it('reduces ratios and refuses non-splits', () => {
    expect(wholeRatio(2, 3)).toEqual({ from: 2, to: 3 });
    expect(wholeRatio(4, 4)).toBeNull();
  });

  it('follows next_url only on Massive, with the key', () => {
    expect(nextPageUrl('https://api.massive.com/stocks/v1/splits?cursor=a', 'K')?.searchParams.get('apiKey')).toBe('K');
    expect(nextPageUrl('https://evil.example/x', 'K')).toBeNull();
  });
});

describe('refreshSplits', () => {
  const deps = (over: Partial<RefreshDeps> = {}): RefreshDeps => ({
    consent: true,
    apiKey: 'K',
    todayNY: '2026-12-01',
    fetch: vi.fn(async () => [sndk]),
    ...over,
  });
  const txs = [tx('SNDK', '2026-03-02'), tx('PTT', '2020-01-01', { market: 'TH' })];

  it('skips without consent or key, and once a day', async () => {
    expect(await refreshSplits(db, txs, deps({ consent: false }))).toBe('skipped');
    expect(await refreshSplits(db, txs, deps({ apiKey: ' ' }))).toBe('skipped');
    const d = deps();
    expect(await refreshSplits(db, txs, d)).toBe('updated');
    expect(await refreshSplits(db, txs, d)).toBe('skipped');
    expect(d.fetch).toHaveBeenCalledTimes(1);
    expect((await readFetchedSplits(db))?.splits.map((s) => s.id)).toEqual([sndk.id]);
  });

  it('fetches again the same day when a new US symbol appears', async () => {
    const d = deps();
    expect(await refreshSplits(db, txs, d)).toBe('updated');
    expect(await refreshSplits(db, [...txs, tx('AAPL', '2026-05-01')], d)).toBe('updated');
    expect(await refreshSplits(db, [...txs, tx('AAPL', '2026-05-01')], d)).toBe('skipped');
    expect(d.fetch).toHaveBeenCalledTimes(2);
  });

  it('fetches again the same day when older notes move the first trade earlier', async () => {
    const d = deps();
    expect(await refreshSplits(db, txs, d)).toBe('updated');
    expect(await refreshSplits(db, [...txs, tx('SNDK', '2026-01-05')], d)).toBe('updated');
    expect(await refreshSplits(db, [...txs, tx('SNDK', '2026-01-05')], d)).toBe('skipped');
    expect(d.fetch).toHaveBeenCalledTimes(2);
  });

  it('asks from the first US trade, capped to two years back', async () => {
    const d = deps();
    await refreshSplits(db, [tx('SNDK', '2020-01-01')], d);
    const call = vi.mocked(d.fetch).mock.calls[0]![0];
    expect(call.since).toBe('2024-12-31');
    expect([...call.symbols]).toEqual(['SNDK']);
  });

  it('keeps what was stored when the fetch fails', async () => {
    await writeFetchedSplits(db, { fetchedOn: '2026-11-01', symbols: ['SNDK'], splits: [sndk] });
    const failing = deps({ fetch: async () => Promise.reject(new BulkError('NETWORK', 'x')) });
    expect(await refreshSplits(db, txs, failing)).toBe('failed');
    expect((await readFetchedSplits(db))?.fetchedOn).toBe('2026-11-01');
  });

  it('wants only counted US stock trades', () => {
    const w = splitWants([
      tx('SNDK', '2026-03-02'),
      tx('X', '2025-01-01', { excludedReason: 'VOIDED' }),
      tx('O', '2025-01-01', { option: {} as Transaction['option'] }),
    ]);
    expect([...w!.symbols]).toEqual(['SNDK']);
    expect(w!.first).toBe('2026-03-02');
  });
});

describe('Massive ticker spelling and fetch errors', () => {
  it('matches BRK.B to the user own spelling', () => {
    const body = { results: [{ ticker: 'BRK.B', execution_date: '2026-03-02', split_from: 1, split_to: 3 }] };
    expect(parseSplitsPage(200, body, new Set(['BRK-B'])).splits.map((s) => s.symbol)).toEqual(['BRK-B']);
  });

  it('remembers a refused key and forgets it after a good fetch', async () => {
    const t = [tx('SNDK', '2026-03-02')];
    const bad: RefreshDeps = {
      consent: true,
      apiKey: 'k',
      todayNY: '2026-12-29',
      fetch: async () => Promise.reject(new BulkError('KEY', 'x')),
    };
    expect(await refreshSplits(db, t, bad)).toBe('failed');
    expect(await readFetchError(db)).toBe('KEY');
    expect(await refreshSplits(db, t, { ...bad, fetch: async () => [] })).toBe('updated');
    expect(await readFetchError(db)).toBeNull();
  });

  it('does not tell about a split of a stock sold out before the day', async () => {
    await db.transactions.bulkPut([
      tx('SNDK', '2026-01-02', { id: 'b', type: 'BUY', units: '1', effectivePrice: '100' } as Partial<Transaction>),
      tx('SNDK', '2026-02-02', { id: 's', type: 'SEL', units: '1', effectivePrice: '120' } as Partial<Transaction>),
    ] as Transaction[]);
    await writeFetchedSplits(db, { fetchedOn: '2026-12-28', symbols: ['SNDK'], splits: [sndk] });
    expect(await applyTrustedSplits(db)).toBe(1); // saved, so a later buy is still right
    expect(await readAutoNew(db)).toEqual([]); // but nothing changed for the user
  });
});

describe('splits Massive applied by itself are remembered until the user is told', () => {
  it('records new ids once, and clears them when acknowledged', async () => {
    await addAutoNew(db, ['a', 'b']);
    await addAutoNew(db, ['b', 'c']);
    expect(await readAutoNew(db)).toEqual(['a', 'b', 'c']);
    await clearAutoNew(db);
    expect(await readAutoNew(db)).toEqual([]);
  });

  it('applyTrustedSplits lists what it saved, and a second run adds nothing', async () => {
    await db.transactions.bulkPut([
      tx('SNDK', '2026-03-02', {
        id: 't1',
        type: 'BUY',
        units: '1',
        quantity: '1',
        effectivePrice: '100',
      } as Partial<Transaction>),
    ] as Transaction[]);
    await writeFetchedSplits(db, { fetchedOn: '2026-12-28', symbols: ['SNDK'], splits: [sndk] });
    expect(await applyTrustedSplits(db)).toBe(1);
    expect(await readAutoNew(db)).toHaveLength(1);
    await clearAutoNew(db);
    expect(await applyTrustedSplits(db)).toBe(0);
    expect(await readAutoNew(db)).toEqual([]); // nothing new, nothing to tell
  });
});
