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

/** Weekly closes from `start` to today, the way Twelve Data answers. */
function fakeFetch(asked: string[]) {
  return vi.fn(async (url: URL) => {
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
