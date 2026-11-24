import { useCallback, useEffect, useRef, useState } from 'react';
import { FetchStage } from '@/features/experimental/FetchStage';
import type { PerfStatus, TrailItem } from '@/features/experimental/perfJobStore';
import { sparkOf } from '@/features/experimental/showcase';
import type { WeeklyRows } from '@/features/experimental/twelveData';

/**
 * Dev server only (`npm run dev`, then /dev/showcase): the price fetch's wait screen fed by made-up series, so its
 * animation can be watched without a key, a vault or the network. App.tsx loads it behind `import.meta.env.DEV`,
 * so the production build leaves it out; nothing here touches the price store.
 */

type Loading = Extract<PerfStatus, { kind: 'loading' }>;
type Shape = 'walk' | 'surge' | 'crash' | 'flat';

const TOTAL = 40;
const BATCH = 8;
const MINUTE_MS = 60_000;
/** Gap between requests inside a burst, roughly a real answer's time. */
const REQUEST_MS = 900;
/** The job keeps this many finished symbols in its trail. */
const TRAIL = 14;
/** Made-up names, never real tickers: some of these series crash on purpose, and that shouldn't read as a call
 * on a real company (user feedback). */
const fakeSymbol = (n: number) => `DEMO${String(n + 1).padStart(2, '0')}`;

/** A small seeded generator, so a symbol draws the same line each time. */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function fakeRows(symbol: string, shape: Shape, weeks = 150): WeeklyRows {
  const r = rng([...symbol].reduce((a, c) => a * 31 + c.charCodeAt(0), 7));
  const drift = { walk: 0.002, surge: 0.03, crash: -0.025, flat: 0 }[shape];
  const vol = shape === 'flat' ? 0.001 : 0.05;
  let p = 20 + r() * 200;
  return Array.from({ length: weeks }, (_, i) => {
    p = Math.max(0.5, p * (1 + drift + (r() - 0.5) * vol));
    return [`2024-${String((i % 12) + 1).padStart(2, '0')}-01`, p];
  });
}

const fakeItem = (symbol: string, shape: Shape = 'walk'): TrailItem => ({
  symbol,
  source: 'NET',
  spark: sparkOf(fakeRows(symbol, shape)),
});

const fresh = (): Loading => ({
  kind: 'loading',
  done: 0,
  total: TOTAL,
  current: fakeSymbol(0),
  waitUntil: null,
  trail: [],
  preview: null,
});

/** The made-up fetch: bursts of 8 a request apart, then a wait out the minute, like Twelve Data's free plan. */
function useFakeFetch(): { status: Loading; push: (item: TrailItem) => void; restart: () => void } {
  const [status, setStatus] = useState(fresh);
  const [run, setRun] = useState(0);
  const extra = useRef(0);

  const push = useCallback((item: TrailItem) => {
    setStatus((s) => ({ ...s, done: s.done + 1, current: item.symbol, trail: [...s.trail, item].slice(-TRAIL) }));
  }, []);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let n = 0;
    let burstAt = Date.now();
    const next = () => {
      if (stopped || n >= TOTAL) return;
      if (n > 0 && n % BATCH === 0 && Date.now() - burstAt < MINUTE_MS) {
        const until = burstAt + MINUTE_MS;
        setStatus((s) => ({ ...s, waitUntil: until }));
        timer = setTimeout(() => {
          burstAt = Date.now();
          setStatus((s) => ({ ...s, waitUntil: null }));
          next();
        }, until - Date.now());
        return;
      }
      const symbol = fakeSymbol(n);
      n++;
      timer = setTimeout(() => {
        push(fakeItem(symbol, n % 5 === 0 ? 'surge' : n % 7 === 0 ? 'crash' : 'walk'));
        next();
      }, REQUEST_MS);
    };
    next();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [run, push]);

  const restart = useCallback(() => {
    extra.current = 0;
    setStatus(fresh());
    setRun((r) => r + 1);
  }, []);

  return {
    status,
    push: (item) => push({ ...item, symbol: `${item.symbol}${++extra.current}` }),
    restart,
  };
}

const button = 'rounded-full border px-3 py-1.5 text-sm font-medium hover:bg-muted';

export function ShowcasePlayground() {
  const { status, push, restart } = useFakeFetch();
  const [key, setKey] = useState(0);
  const again = () => {
    restart();
    setKey((k) => k + 1);
  };
  return (
    <main className="mx-auto max-w-6xl space-y-4 p-4 sm:p-8">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-lg font-semibold">Dev · price fetch showcase (fake data)</h1>
        <button type="button" className={button} onClick={() => push(fakeItem('SURGE', 'surge'))}>
          + surging stock
        </button>
        <button type="button" className={button} onClick={() => push(fakeItem('CRASH', 'crash'))}>
          + crashing stock
        </button>
        <button type="button" className={button} onClick={() => push(fakeItem('FLAT', 'flat'))}>
          + flat stock
        </button>
        <button
          type="button"
          className={button}
          onClick={() => {
            for (let i = 0; i < BATCH; i++) push(fakeItem('BURST'));
          }}
        >
          + burst of 8
        </button>
        <button type="button" className={button} onClick={() => document.documentElement.classList.toggle('dark')}>
          light / dark
        </button>
        <button type="button" className={button} onClick={again}>
          restart
        </button>
      </header>
      <FetchStage key={key} status={status} onCancel={again} />
    </main>
  );
}
