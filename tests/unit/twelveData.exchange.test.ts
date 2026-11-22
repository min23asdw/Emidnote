import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Twelve Data asks with the exchange when the position has one (a ticker can exist on several), falls back to the
 * ticker alone when the provider refuses it, and keeps two exchanges of one ticker apart in the store.
 * The API takes `exchange=NASDAQ|NYSE` for Dime's XNAS/XNYS/ARCX; `mic_code=XNAS` is refused (its Nasdaq MICs are
 * the segments XNGS/XNMS), checked against the real API in Nov 2026.
 */

type Td = typeof import('@/features/experimental/twelveData');
let td: Td;
beforeEach(async () => {
  vi.resetModules();
  td = await import('@/features/experimental/twelveData');
  await td.clearPriceCache();
});
afterEach(() => vi.unstubAllGlobals());

const reply = (body: unknown) => ({ status: 200, json: async () => body }) as Response;
const ok = (close: string) => reply({ status: 'ok', values: [{ datetime: '2026-10-19', close }] });
const notFound = () => reply({ status: 'error', code: 404, message: 'symbol missing' });
const opts = (over: Partial<import('@/features/experimental/twelveData').FetchOptions> = {}) => ({
  apiKey: 'K',
  from: '2026-10-05',
  needUntil: '2026-10-28',
  today: '2026-10-28',
  adjust: 'none' as const,
  ...over,
});
const urlOf = (m: ReturnType<typeof vi.fn>, i: number) => (m.mock.calls[i] as unknown as [URL])[0];

describe('exchangeParam', () => {
  it('maps the MICs the API was seen to accept, and nothing else', () => {
    expect(td.exchangeParam('XNAS')).toBe('NASDAQ');
    expect(td.exchangeParam('XNYS')).toBe('NYSE');
    expect(td.exchangeParam('ARCX')).toBe('NYSE');
    expect(td.exchangeParam('BATS')).toBe('CBOE');
    expect(td.exchangeParam('XASE')).toBeUndefined();
    expect(td.exchangeParam(undefined)).toBeUndefined();
    expect(td.exchangeParam('')).toBeUndefined();
  });
});

describe('weeklyCloses with an exchange', () => {
  it('sends the exchange and stores the series under its own key', async () => {
    const f = vi.fn(async () => ok('100'));
    vi.stubGlobal('fetch', f);
    const rows = await td.weeklyCloses('AAPL', opts({ exchange: 'NASDAQ' }));
    expect(rows).toEqual([['2026-10-19', 100]]);
    expect(urlOf(f, 0).searchParams.get('exchange')).toBe('NASDAQ');
    expect(urlOf(f, 0).searchParams.get('mic_code')).toBeNull();
    // Same day again: served from the store.
    await td.weeklyCloses('AAPL', opts({ exchange: 'NASDAQ' }));
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('sends no exchange param when none is given', async () => {
    const f = vi.fn(async () => ok('1'));
    vi.stubGlobal('fetch', f);
    await td.weeklyCloses('AAPL', opts());
    expect(urlOf(f, 0).searchParams.has('exchange')).toBe(false);
  });

  it('falls back to the ticker alone when the exchange is refused, and says so', async () => {
    const f = vi.fn(async (u: URL) => (u.searchParams.has('exchange') ? notFound() : ok('50')));
    vi.stubGlobal('fetch', f);
    const onFallback = vi.fn();
    const rows = await td.weeklyCloses('IVV', opts({ exchange: 'NASDAQ', onFallback }));
    expect(rows).toEqual([['2026-10-19', 50]]);
    expect(f).toHaveBeenCalledTimes(2);
    expect(urlOf(f, 1).searchParams.has('exchange')).toBe(false);
    expect(onFallback).toHaveBeenCalledTimes(1);

    // Remembered: the refused exchange is not asked again, and the stored ticker series is used.
    const again = vi.fn();
    expect(await td.weeklyCloses('IVV', opts({ exchange: 'NASDAQ', onFallback: again }))).toEqual(rows);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('throws NOT_FOUND when the ticker alone is refused too', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => notFound()),
    );
    await expect(td.weeklyCloses('ZZZZ', opts({ exchange: 'NYSE' }))).rejects.toMatchObject({ kind: 'NOT_FOUND' });
  });

  it('does not fall back on a key or limit error', async () => {
    const f = vi.fn(async () => reply({ status: 'error', code: 429, message: 'limit' }));
    vi.stubGlobal('fetch', f);
    await expect(td.weeklyCloses('AAPL', opts({ exchange: 'NASDAQ' }))).rejects.toMatchObject({ kind: 'LIMIT' });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('keeps one ticker on two exchanges apart', async () => {
    const f = vi.fn(async (u: URL) => ok(u.searchParams.get('exchange') === 'NYSE' ? '10' : '20'));
    vi.stubGlobal('fetch', f);
    const nyse = await td.weeklyCloses('DUAL', opts({ exchange: 'NYSE' }));
    const nasdaq = await td.weeklyCloses('DUAL', opts({ exchange: 'NASDAQ' }));
    expect(nyse[0]![1]).toBe(10);
    expect(nasdaq[0]![1]).toBe(20);
    expect(f).toHaveBeenCalledTimes(2);
    // Each is still its own on a later read.
    expect((await td.weeklyCloses('DUAL', opts({ exchange: 'NYSE' })))[0]![1]).toBe(10);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('uses a series stored before exchanges were sent instead of fetching again', async () => {
    const f = vi.fn(async () => ok('1'));
    vi.stubGlobal('fetch', f);
    await td.weeklyCloses('OLD', opts()); // ticker-only, as older versions stored it
    f.mockClear();
    const rows = await td.weeklyCloses('OLD', opts({ exchange: 'NASDAQ' }));
    expect(rows).toEqual([['2026-10-19', 1]]);
    expect(f).not.toHaveBeenCalled();
  });

  it('pendingFetch follows the same resolution', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ok('1')),
    );
    expect(await td.pendingFetch('AAPL', { ...opts(), exchange: 'NASDAQ' })).toMatchObject({ update: false });
    await td.weeklyCloses('AAPL', opts({ exchange: 'NASDAQ' }));
    expect(await td.pendingFetch('AAPL', { ...opts(), exchange: 'NASDAQ' })).toBeNull();
  });
});
