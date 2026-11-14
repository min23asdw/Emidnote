import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PerfLedger } from '@/features/experimental/perfJob';
import type { PerfTrade } from '@/domain/performance';

const TODAY = '2026-11-13';

const trade = (date: string, symbol: string, type: PerfTrade['type'], units: number): PerfTrade => ({
  date,
  symbol,
  type,
  units,
  flowTHB: null,
  flowUSD: type === 'SEL' ? units * 10 : -units * 10,
  price: 10,
});

/** A fresh module per test: the per-minute request window lives in module state. */
async function load() {
  vi.resetModules();
  const job = await import('@/features/experimental/perfJob');
  const store = await import('@/features/experimental/perfJobStore');
  const prices = await import('@/features/experimental/priceStore');
  return { ...job, ...store, ...prices };
}

/** Grouped-daily answers from Massive: `closes` for every day asked, or an HTTP error status. */
interface FakeMassive {
  days: string[];
  closes: Record<string, number>;
  status?: number;
}

/** Weekly closes from `start` to today, the way Twelve Data answers; Massive's grouped days when `massive` is set. */
function fakeFetch(asked: string[], massive?: FakeMassive) {
  return vi.fn(async (url: URL) => {
    if (massive && url.hostname === 'api.massive.com') {
      massive.days.push(url.pathname.split('/').at(-1)!);
      const status = massive.status ?? 200;
      const results = Object.entries(massive.closes).map(([T, c]) => ({ T, c }));
      return { status, json: async () => (status === 200 ? { results } : { status: 'ERROR' }) } as Response;
    }
    const symbol = url.searchParams.get('symbol')!;
    asked.push(symbol);
    const start = Date.parse(`${url.searchParams.get('start_date')}T00:00:00Z`);
    const values: { datetime: string; close: string }[] = [];
    for (let t = start; t <= Date.parse(`${TODAY}T00:00:00Z`); t += 7 * 86_400_000) {
      values.push({ datetime: new Date(t).toISOString().slice(0, 10), close: '10' });
    }
    return { json: async () => ({ status: 'ok', values }) } as Response;
  });
}

describe('heldUntil', () => {
  it('a reverse split then a full sale ends the holding on the sale day', async () => {
    const { heldUntil } = await load();
    const ledger: PerfLedger = {
      trades: [trade('2026-01-05', 'RS', 'BUY', 100), trade('2026-06-01', 'RS', 'SEL', 10)],
      splits: [{ symbol: 'RS', date: '2026-03-02', ratio: 0.1 }],
    };
    expect(heldUntil(ledger, TODAY).get('RS')).toBe('2026-06-01');
  });

  it('a forward split then a partial sale is still held', async () => {
    const { heldUntil } = await load();
    const ledger: PerfLedger = {
      trades: [trade('2026-01-05', 'FS', 'BUY', 10), trade('2026-06-01', 'FS', 'SEL', 30)],
      splits: [{ symbol: 'FS', date: '2026-03-02', ratio: 4 }],
    };
    expect(heldUntil(ledger, TODAY).get('FS')).toBe(TODAY);
  });

  it('a split on the trade day applies before that trade', async () => {
    const { heldUntil } = await load();
    const ledger: PerfLedger = {
      trades: [trade('2026-01-05', 'SD', 'BUY', 10), trade('2026-03-02', 'SD', 'SEL', 20)],
      splits: [{ symbol: 'SD', date: '2026-03-02', ratio: 2 }],
    };
    expect(heldUntil(ledger, TODAY).get('SD')).toBe('2026-03-02');
  });
});

describe('etaMinutes', () => {
  it('the two quotas run side by side: the slower one sets the time', async () => {
    const { etaMinutes } = await load();
    expect(etaMinutes(0, 0)).toBe(1);
    // 11 grouped calls take 3 minutes at 5 a minute, 17 Twelve Data calls 3 at 8 a minute: 3 side by side, not 5.
    expect(etaMinutes(11, 17)).toBe(3);
    expect(etaMinutes(2, 17)).toBe(3);
  });
});

describe('startPerfJob update run', () => {
  const asked: string[] = [];
  const ledger: PerfLedger = {
    trades: [
      trade('2026-01-05', 'HELD', 'BUY', 5),
      trade('2026-01-05', 'GONE', 'BUY', 5),
      trade('2026-02-02', 'GONE', 'SEL', 5),
    ],
    splits: [],
  };

  beforeEach(() => {
    asked.length = 0;
    vi.stubGlobal('fetch', fakeFetch(asked));
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    const { clearPrices } = await load();
    await clearPrices();
  });

  it('asks only for what is missing, and counts progress over those requests', async () => {
    const m = await load();
    // Stored a week ago: everything up to then.
    await m.startPerfJob(ledger, 'k', '2026-11-06');
    expect(asked).toHaveLength(6);

    const n = await load();
    const totals = new Set<number>();
    asked.length = 0;
    const stop = n.onPerfStatus((s) => {
      if (s.kind === 'loading') totals.add(s.total);
    });
    await n.startPerfJob(ledger, 'k', TODAY);
    stop();
    // GONE was sold out long before the stored weeks: not asked again.
    expect(asked.sort()).toEqual(['GLD', 'HELD', 'QQQ', 'SPY', 'USD/THB']);
    expect([...totals]).toEqual([5]);
    const done = n.perfJobStatus();
    expect(done.kind === 'ready' && done.requests).toBe(5);
  });

  it('drawing from the store reports how many tickers an update would ask for', async () => {
    const m = await load();
    await m.startPerfJob(ledger, 'k', '2026-11-06');
    const n = await load();
    asked.length = 0;
    await n.startPerfJob(ledger, '', TODAY, { storedOnly: true });
    expect(asked).toHaveLength(0);
    const s = n.perfJobStatus();
    expect(s.kind === 'ready' && s.pending).toBe(5);
  });
});

describe('startPerfJob update run with a Massive key', () => {
  const asked: string[] = [];
  const ledger: PerfLedger = { trades: [trade('2026-01-05', 'HELD', 'BUY', 5)], splits: [] };
  const prefs = new Map<string, string>();

  beforeEach(() => {
    asked.length = 0;
    prefs.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => prefs.get(k) ?? null,
      setItem: (k: string, v: string) => prefs.set(k, v),
    });
    // Friday evening in New York: the free plan doesn't serve Friday's close yet.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-13T22:00:00Z'));
  });
  afterEach(async () => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    const { clearPrices } = await load();
    await clearPrices();
  });

  /** Stores everything up to a week ago through Twelve Data, then updates with Massive answering. */
  async function update(massive: FakeMassive, next: PerfLedger = ledger) {
    vi.stubGlobal('fetch', fakeFetch(asked));
    await (await load()).startPerfJob(ledger, 'k', '2026-11-06');
    asked.length = 0;
    vi.stubGlobal('fetch', fakeFetch(asked, massive));
    const n = await load();
    const { writeMassiveKey } = await import('@/features/experimental/massive');
    writeMassiveKey('mk');
    const totals: number[] = [];
    const stop = n.onPerfStatus((s) => {
      if (s.kind === 'loading' && totals.at(-1) !== s.total) totals.push(s.total);
    });
    await n.startPerfJob(next, 'k', TODAY);
    stop();
    return { n, totals, status: n.perfJobStatus() };
  }

  it('one grouped request per missing week updates stored stocks; Twelve Data keeps USD/THB and the benchmarks', async () => {
    const massive: FakeMassive = { days: [], closes: { HELD: 12, OTHER: 3 } };
    const { n, totals, status } = await update(massive);
    expect(massive.days).toEqual(['2026-11-12']);
    expect(asked.sort()).toEqual(['GLD', 'QQQ', 'SPY', 'USD/THB']);
    expect(totals).toEqual([5]);
    expect(status.kind === 'ready' && status.requests).toBe(5);
    expect(status.kind === 'ready' && status.bulkError).toBeNull();
    const stored = await n.readSeries('HELD|none');
    expect(stored?.rows.slice(-2)).toEqual([
      ['2026-11-02', 10],
      ['2026-11-09', 12],
    ]);
    expect(stored?.fetchedOn).toBe(TODAY);
  });

  it('a ticker missing from the grouped days falls back to Twelve Data', async () => {
    const massive: FakeMassive = { days: [], closes: { OTHER: 3 } };
    const { totals } = await update(massive);
    expect(asked.sort()).toEqual(['GLD', 'HELD', 'QQQ', 'SPY', 'USD/THB']);
    // One grouped day (the stored series ends at this week), then the ticker left over joins the Twelve Data count.
    expect(totals).toEqual([5, 6]);
  });

  it('a ticker first bought inside the grouped weeks is read from them, not fetched from Twelve Data', async () => {
    const massive: FakeMassive = { days: [], closes: { HELD: 12, NEW: 7 } };
    const next: PerfLedger = { ...ledger, trades: [...ledger.trades, trade('2026-11-10', 'NEW', 'BUY', 1)] };
    const { n } = await update(massive, next);
    expect(massive.days).toEqual(['2026-11-12']);
    expect(asked.sort()).toEqual(['GLD', 'QQQ', 'SPY', 'USD/THB']);
    const stored = await n.readSeries('NEW|none');
    expect(stored?.rows).toEqual([['2026-11-09', 7]]);
    expect(stored?.from).toBe('2026-11-09');
  });

  it('a first fetch of many recently bought tickers reads them from grouped weeks', async () => {
    const recent: PerfLedger = {
      trades: Array.from({ length: 12 }, (_, i) => trade('2026-11-10', `T${i}`, 'BUY', 1)),
      splits: [],
    };
    const massive: FakeMassive = {
      days: [],
      closes: Object.fromEntries(recent.trades.map((t) => [t.symbol, 5])),
    };
    vi.stubGlobal('fetch', fakeFetch(asked, massive));
    const n = await load();
    (await import('@/features/experimental/massive')).writeMassiveKey('mk');
    await n.startPerfJob(recent, 'k', TODAY);
    expect(massive.days).toEqual(['2026-11-12']);
    expect(asked.sort()).toEqual(['GLD', 'QQQ', 'SPY', 'USD/THB']);
    const stored = await n.readSeries('T0|none');
    expect(stored?.rows).toEqual([['2026-11-09', 5]]);
    expect(stored?.from).toBe('2026-11-09');
  });

  it('Twelve Data starts while the grouped days are still loading (separate quotas)', async () => {
    let twelveAsked!: () => void;
    const twelveStarted = new Promise<void>((r) => (twelveAsked = r));
    const inner = fakeFetch(asked, { days: [], closes: { HELD: 12 } });
    vi.stubGlobal('fetch', fakeFetch(asked));
    await (await load()).startPerfJob(ledger, 'k', '2026-11-06');
    asked.length = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: URL) => {
        if (url.hostname === 'api.massive.com') await twelveStarted;
        else twelveAsked();
        return inner(url);
      }),
    );
    const n = await load();
    (await import('@/features/experimental/massive')).writeMassiveKey('mk');
    await n.startPerfJob(ledger, 'k', TODAY);
    expect(asked.sort()).toEqual(['GLD', 'QQQ', 'SPY', 'USD/THB']);
  });

  it('a refused key leaves everything to Twelve Data and says so', async () => {
    const massive: FakeMassive = { days: [], closes: {}, status: 401 };
    const { status } = await update(massive);
    expect(massive.days).toHaveLength(1);
    expect(asked.sort()).toEqual(['GLD', 'HELD', 'QQQ', 'SPY', 'USD/THB']);
    expect(status.kind === 'ready' && status.bulkError).toBe('KEY');
  });
});
