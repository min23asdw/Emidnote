import { lazy, type ComponentType } from 'react';

/**
 * The lazy pages' imports, shared by the router (App.tsx) and prefetching, so a page fetched ahead of time is the one
 * the router renders. The browser keeps each module after its first import, so calling a loader twice costs nothing.
 */
/** A page's import that keeps the module once it has arrived, so the router can render a fetched page at once. */
export interface PageLoader<M> {
  (): Promise<M>;
  /** The module, once fetched (ahead of time or by a visit); undefined before. */
  loaded: () => M | undefined;
}

/**
 * A lazy page that shows at once when its code was already fetched (ahead of time, or by an earlier visit). React reads
 * a thenable that resolves on the spot without suspending; a real promise always suspended the first render, and React
 * held that page back for about 300 ms (user feedback: the tour's switch to Experimental lagged).
 */
export function lazyPage<M>(loader: PageLoader<M>, pick: (m: M) => ComponentType) {
  return lazy(() => {
    const m = loader.loaded();
    if (!m) return loader().then((mod) => ({ default: pick(mod) }));
    const ready = { default: pick(m) };
    return { then: (ok: (v: typeof ready) => unknown) => ok(ready) } as unknown as Promise<typeof ready>;
  });
}

function keep<M>(fetch: () => Promise<M>): PageLoader<M> {
  let mod: M | undefined;
  const load = () =>
    fetch().then((m) => {
      mod = m;
      return m;
    });
  return Object.assign(load, { loaded: () => mod });
}

export const loadImport = keep(() => import('@/features/import/ImportPage'));
export const loadTransactions = keep(() => import('@/features/transactions/TransactionsPage'));
export const loadReview = keep(() => import('@/features/review/ReviewPage'));
export const loadTax = keep(() => import('@/features/tax/TaxPage'));
export const loadGmailGuide = keep(() => import('@/features/import/guide/GmailGuidePage'));
export const loadOutlookGuide = keep(() => import('@/features/import/guide/OutlookGuidePage'));
export const loadExperimental = keep(() => import('@/features/experimental/ExperimentalPage'));
export const loadLegal = keep(() => import('@/features/legal/LegalPage'));
export const loadSettings = keep(() => import('@/features/settings/SettingsPage'));
/** Sales and cost, a view inside Transactions: its own chunk, since it runs the tax engine the table never needs. */
export const loadSalesView = keep(() => import('@/features/transactions/SalesView'));

const BY_PATH: Readonly<Record<string, () => Promise<unknown>>> = {
  '/import': loadImport,
  '/transactions': loadTransactions,
  '/review': loadReview,
  '/tax': loadTax,
  '/experimental': loadExperimental,
  '/settings': loadSettings,
  '/legal': loadLegal,
};

/** The pages most visits go to next, fetched in this order once the first page has settled. */
const IDLE_PREFETCH = ['/transactions', '/import', '/review', '/tax', '/settings'] as const;

const startedData = new Set<string>();

/**
 * Reads a page's data ahead of time (the tour does this for the next stop). Fills the same in-memory caches the pages
 * start from; the pages' live queries still refresh them, so nothing shown can be stale. `demo`: the page will run on
 * the tour's demo database.
 */
export function prefetchData(route: string, demo: boolean): void {
  const [path, query] = route.split('?') as [string, string | undefined];
  const key = `${path}|${query ?? ''}|${demo}`;
  if (startedData.has(key)) return;
  startedData.add(key);
  const done = (p: Promise<unknown>) => void p.catch(() => undefined).finally(() => startedData.delete(key));
  // Sales and cost, and the Tax page: the tax engine's model too (user feedback: the switch to Sales lagged).
  const sales = path === '/transactions' && new URLSearchParams(query).get('view') === 'sales';
  if (sales) void loadSalesView().catch(() => undefined);
  if (path === '/tax' || sales) {
    void Promise.all([
      import('@/features/tax/useTaxData'),
      import('@/db/dexie'),
      demo ? import('@/features/demo/demoSeed').then((m) => m.ensureDemo()) : undefined,
    ])
      .then(([t, d]) => t.prefetchTaxModel(demo ? d.getDemoDb() : d.getRealDb()))
      .catch(() => undefined);
  }
  if (path === '/transactions') {
    done(
      Promise.all([
        import('@/features/transactions/txCache'),
        import('@/db/dexie'),
        // The demo database is filled on first use: read it once it is, or the read finds it empty.
        demo ? import('@/features/demo/demoSeed').then((m) => m.ensureDemo()) : undefined,
      ]).then(([c, d]) => {
        const db = demo ? d.getDemoDb() : d.getRealDb();
        return c.cachedTx(db.name) ? undefined : c.loadTx(db);
      }),
    );
  } else if (path === '/experimental' && new URLSearchParams(query).get('sample') === '1') {
    done(
      Promise.all([import('@/features/experimental/samplePerf'), import('@/export/download')]).then(([m, f]) =>
        m.cachedSamplePerformance(f.fileDate()),
      ),
    );
  } else startedData.delete(key);
}

const started = new Set<string>();

/** Starts loading a page's code (hover, focus or touch on its link). Safe to call often; a failure may retry. */
export function prefetchRoute(path: string): void {
  const load = BY_PATH[path];
  if (!load || started.has(path)) return;
  started.add(path);
  load().catch(() => started.delete(path));
}

interface NetworkInfo {
  saveData?: boolean;
  effectiveType?: string;
}

/** Data saver on, or a 2G-class link: don't spend the user's data on pages they may never open. */
export function shouldSkipIdlePrefetch(connection: NetworkInfo | undefined): boolean {
  if (!connection) return false;
  return connection.saveData === true || /(^|-)2g$/.test(connection.effectiveType ?? '');
}

const whenIdle = (fn: () => void, timeout: number): void => {
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(fn, { timeout });
  else window.setTimeout(fn, Math.min(timeout, 1000));
};

/** Runs `fn` `delayMs` after the window's load event (at once if it has fired and there is no delay). */
const afterLoad = (fn: () => void, delayMs: number): void => {
  const later = () => (delayMs > 0 ? window.setTimeout(fn, delayMs) : fn());
  if (document.readyState === 'complete') later();
  else window.addEventListener('load', later, { once: true });
};

/**
 * Phones have no hover, so the main pages are fetched ahead of time instead: one at a time, each when the browser is
 * idle, so they never compete with what the user is doing. It waits until a while after the load event: requests that
 * start earlier count against the first paint (Lighthouse folds them into LCP, and TaxPage pulls in the 250 KB chart
 * library). First visit only matters: later visits come from the service worker's precache.
 */
export function prefetchWhenIdle(paths: readonly string[] = IDLE_PREFETCH, timeout = 4000, afterLoadMs = 3000): void {
  const nav = navigator as Navigator & { connection?: NetworkInfo };
  if (shouldSkipIdlePrefetch(nav.connection)) return;
  const next = (i: number) => {
    const path = paths[i];
    if (path === undefined) return;
    whenIdle(() => {
      const load = BY_PATH[path];
      if (!load || started.has(path)) return next(i + 1);
      started.add(path);
      load()
        .catch(() => started.delete(path))
        .finally(() => next(i + 1));
    }, timeout);
  };
  afterLoad(() => next(0), afterLoadMs);
}

/** Tests only. */
export function resetPrefetchForTests(): void {
  started.clear();
}
