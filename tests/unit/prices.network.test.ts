import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The fetch layers of both price providers against a stubbed `fetch`: what is asked, what is stored, and how HTTP
 * failures, bad JSON and an abort surface. Modules are re-imported per test so the per-minute limiters start empty.
 */

type Td = typeof import('@/features/experimental/twelveData');
type Ms = typeof import('@/features/experimental/massive');

let td: Td;
let ms: Ms;
beforeEach(async () => {
  vi.resetModules();
  td = await import('@/features/experimental/twelveData');
  ms = await import('@/features/experimental/massive');
  await td.clearPriceCache();
});
afterEach(() => vi.unstubAllGlobals());

const reply = (body: unknown, status = 200) => ({ status, json: async () => body }) as Response;

const tdOptions = (over: Partial<import('@/features/experimental/twelveData').FetchOptions> = {}) => ({
  apiKey: 'KEY1',
  from: '2026-10-05',
  needUntil: '2026-10-28',
  today: '2026-10-28',
  adjust: 'none' as const,
  ...over,
});

const hangs = () =>
  vi.fn(
    (_u: unknown, init: RequestInit) =>
      new Promise<Response>((_, reject) =>
        init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))),
      ),
  );

describe('request timeout and offline', () => {
  const want = [{ symbol: 'A', start: '2026-11-02', through: '2026-11-02' }];
  // The 15 s limit runs at once; every other timer is left alone.
  const shortTimeout = () => {
    const real = globalThis.setTimeout;
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number, ...a: unknown[]) =>
      real(fn, ms === 15_000 ? 0 : ms, ...a)) as typeof setTimeout);
  };
  afterEach(() => vi.restoreAllMocks());

  it('Twelve Data: a stalled request becomes TIMEOUT after 15 s', async () => {
    vi.stubGlobal('fetch', hangs());
    shortTimeout();
    await expect(td.weeklyCloses('A', tdOptions())).rejects.toMatchObject({ kind: 'TIMEOUT' });
  });

  it('Twelve Data: a user cancel stays an abort, not a timeout', async () => {
    const ctl = new AbortController();
    vi.stubGlobal('fetch', hangs());
    const p = td.weeklyCloses('A', tdOptions({ signal: ctl.signal }));
    const seen = expect(p).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    ctl.abort();
    await seen;
  });

  it('Twelve Data: offline fails with OFFLINE without calling fetch', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('navigator', { onLine: false });
    await expect(td.weeklyCloses('A', tdOptions())).rejects.toMatchObject({ kind: 'OFFLINE' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('Massive: a stalled request becomes TIMEOUT after 15 s', async () => {
    vi.stubGlobal('fetch', hangs());
    shortTimeout();
    await expect(ms.bulkWeekly(want, { apiKey: 'K', todayNY: '2026-11-20' })).rejects.toMatchObject({
      kind: 'TIMEOUT',
    });
  });
});

describe('Twelve Data weeklyCloses', () => {
  const ok = (values: { datetime: string; close: string }[]) => reply({ status: 'ok', values });

  it('asks once with the key, symbol, start and adjust mode, returns oldest first and stores what it got', async () => {
    const fetchMock = vi.fn(async () =>
      ok([
        { datetime: '2026-10-19', close: '11.5' },
        { datetime: '2026-10-12', close: '10' },
      ]),
    );
    vi.stubGlobal('fetch', fetchMock);
    const rows = await td.weeklyCloses('QQQ', tdOptions());
    expect(rows).toEqual([
      ['2026-10-12', 10],
      ['2026-10-19', 11.5],
    ]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.origin).toBe('https://api.twelvedata.com');
    expect(url.searchParams.get('symbol')).toBe('QQQ');
    expect(url.searchParams.get('start_date')).toBe('2026-10-05');
    expect(url.searchParams.get('interval')).toBe('1week');
    expect(url.searchParams.get('adjust')).toBe('none');
    expect(url.searchParams.get('apikey')).toBe('KEY1');
    expect(init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });

    // Same day: served from the store, no second request.
    expect(await td.weeklyCloses('QQQ', tdOptions())).toEqual(rows);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // The unadjusted and split-adjusted series of one ticker are separate.
    await td.weeklyCloses('QQQ', tdOptions({ adjust: 'splits' }));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('a later day asks only from the newest stored week and merges, the fresh close replacing the old', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        ok([
          { datetime: '2026-10-12', close: '10' },
          { datetime: '2026-10-19', close: '11' },
        ]),
      )
      .mockResolvedValueOnce(
        ok([
          { datetime: '2026-10-19', close: '11.75' },
          { datetime: '2026-10-26', close: '12' },
        ]),
      );
    vi.stubGlobal('fetch', fetchMock);
    await td.weeklyCloses('QQQ', tdOptions({ today: '2026-10-21', needUntil: '2026-10-21' }));
    const rows = await td.weeklyCloses('QQQ', tdOptions());
    expect((fetchMock.mock.calls[1] as unknown as [URL])[0].searchParams.get('start_date')).toBe('2026-10-19');
    expect(rows).toEqual([
      ['2026-10-12', 10],
      ['2026-10-19', 11.75],
      ['2026-10-26', 12],
    ]);
  });

  it('a failed request stores nothing, so the next call asks again', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(reply({ status: 'error', code: 429, message: 'limit' }))
      .mockResolvedValueOnce(ok([{ datetime: '2026-10-12', close: '10' }]));
    vi.stubGlobal('fetch', fetchMock);
    await expect(td.weeklyCloses('QQQ', tdOptions())).rejects.toMatchObject({ kind: 'LIMIT' });
    expect(await td.weeklyCloses('QQQ', tdOptions())).toEqual([['2026-10-12', 10]]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('an unknown symbol is remembered as missing and never asked twice', async () => {
    const fetchMock = vi.fn(async () => reply({ status: 'error', code: 404, message: 'nope' }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(td.weeklyCloses('ZZZZ', tdOptions())).rejects.toMatchObject({ kind: 'NOT_FOUND' });
    await expect(
      td.weeklyCloses('ZZZZ', tdOptions({ today: '2026-11-30', needUntil: '2026-11-30' })),
    ).rejects.toMatchObject({ kind: 'NOT_FOUND' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('a network failure and a body that is not JSON are NETWORK; an unrelated JSON body is BAD_RESPONSE', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce({
          status: 200,
          json: async () => {
            throw new SyntaxError('Unexpected token <');
          },
        } as unknown as Response)
        .mockResolvedValueOnce(reply({ hello: 'world' })),
    );
    await expect(td.weeklyCloses('A', tdOptions())).rejects.toMatchObject({
      kind: 'NETWORK',
      message: 'Failed to fetch',
    });
    await expect(td.weeklyCloses('A', tdOptions())).rejects.toMatchObject({ kind: 'NETWORK' });
    await expect(td.weeklyCloses('A', tdOptions())).rejects.toMatchObject({ kind: 'BAD_RESPONSE' });
  });

  it('an abort is rethrown as is, not disguised as a network error', async () => {
    const ctl = new AbortController();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        ctl.abort();
        throw new DOMException('aborted', 'AbortError');
      }),
    );
    await expect(td.weeklyCloses('A', tdOptions({ signal: ctl.signal }))).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('storedOnly never fetches: NOT_FOUND without a stored series, the rows with one', async () => {
    const fetchMock = vi.fn(async () => ok([{ datetime: '2026-10-12', close: '10' }]));
    vi.stubGlobal('fetch', fetchMock);
    await expect(td.weeklyCloses('A', tdOptions({ storedOnly: true }))).rejects.toMatchObject({ kind: 'NOT_FOUND' });
    expect(fetchMock).not.toHaveBeenCalled();
    await td.weeklyCloses('A', tdOptions());
    expect(await td.weeklyCloses('A', tdOptions({ storedOnly: true }))).toEqual([['2026-10-12', 10]]);
  });

  it('storeWeeks merges rows from elsewhere by week, oldest first, the fresh close winning', async () => {
    await td.storeWeeks(
      'QQQ',
      'none',
      [
        ['2026-10-12', 10],
        ['2026-10-19', 11],
      ],
      '2026-10-20',
    );
    const rows = await td.storeWeeks(
      'QQQ',
      'none',
      [
        ['2026-10-26', 12],
        ['2026-10-19', 11.5],
      ],
      '2026-10-28',
    );
    expect(rows).toEqual([
      ['2026-10-12', 10],
      ['2026-10-19', 11.5],
      ['2026-10-26', 12],
    ]);
    expect(await td.pendingFetch('QQQ', tdOptions({ from: '2026-10-12' }))).toBeNull(); // marked fetched today
  });

  it('parseResponse drops a zero or negative close and keeps the date part of a timestamp', () => {
    expect(
      td.parseResponse({
        status: 'ok',
        values: [
          { datetime: '2026-10-12 00:00:00', close: '0' },
          { datetime: '2026-10-19 00:00:00', close: '-1' },
          { datetime: '2026-10-26 00:00:00', close: '5.5' },
        ],
      }),
    ).toEqual([['2026-10-26', 5.5]]);
  });
});

describe('Massive bulkWeekly failures', () => {
  const want = [{ symbol: 'A', start: '2026-11-02', through: '2026-11-02' }];
  const o = { apiKey: 'SECRET', todayNY: '2026-11-20' };

  it('sends the date and key but never a ticker, with credentials omitted', async () => {
    const fetchMock = vi.fn(async () => reply({ results: [{ T: 'A', c: 4 }] }));
    vi.stubGlobal('fetch', fetchMock);
    await ms.bulkWeekly(want, o);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.origin).toBe('https://api.massive.com');
    expect(url.pathname).toBe('/v2/aggs/grouped/locale/us/market/stocks/2026-11-06');
    expect(url.searchParams.get('apiKey')).toBe('SECRET');
    expect(url.toString()).not.toMatch(/symbol|ticker|[?&]T=/i);
    expect(init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
  });

  it.each([
    [401, 'KEY'],
    [429, 'LIMIT'],
    [403, 'UNAVAILABLE'],
    [500, 'BAD_RESPONSE'],
  ])('HTTP %i surfaces as %s and no partial result is returned', async (status, kind) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => reply({ results: [{ T: 'A', c: 4 }] }, status)),
    );
    await expect(ms.bulkWeekly(want, o)).rejects.toMatchObject({ kind });
  });

  it('a network failure or a body that is not JSON is NETWORK', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new TypeError('offline')));
    await expect(ms.bulkWeekly(want, o)).rejects.toMatchObject({ kind: 'NETWORK', message: 'offline' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        status: 200,
        json: async () => {
          throw new SyntaxError('bad json');
        },
      })),
    );
    await expect(ms.bulkWeekly(want, o)).rejects.toMatchObject({ kind: 'NETWORK', message: 'bad json' });
  });

  it('an abort is rethrown as is', async () => {
    const ctl = new AbortController();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        ctl.abort();
        throw new DOMException('aborted', 'AbortError');
      }),
    );
    await expect(ms.bulkWeekly(want, { ...o, signal: ctl.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('a zero or negative close is dropped and the ticker is then left out', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        reply({
          results: [
            { T: 'A', c: 0 },
            { T: 'B', c: -2 },
          ],
        }),
      ),
    );
    expect((await ms.bulkWeekly(want, o)).size).toBe(0);
  });
});
