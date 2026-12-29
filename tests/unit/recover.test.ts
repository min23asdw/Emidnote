import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

/**
 * public/recover.js: after a release, a page (or service-worker cache) from before it can point at script files that
 * are gone; the host answers index.html, the browser refuses it as a module and nothing in the app can run. This plain
 * script must clean up and reload once, without ever looping and without touching the person's data.
 */
const SCRIPT = readFileSync('public/recover.js', 'utf8');

type Handler = (e: unknown) => void;

function page(opts: { storage?: 'ok' | 'throws'; noSw?: boolean; noCaches?: boolean } = {}) {
  const handlers = new Map<string, Handler>();
  const store = new Map<string, string>();
  const unregister = vi.fn(() => Promise.resolve(true));
  const deleteCache = vi.fn(() => Promise.resolve(true));
  const reload = vi.fn();
  const deleteDatabase = vi.fn();
  const win = {
    addEventListener: (type: string, fn: Handler) => handlers.set(type, fn),
    caches: opts.noCaches
      ? undefined
      : { keys: () => Promise.resolve(['workbox-precache', 'demo-notes']), delete: deleteCache },
    indexedDB: { deleteDatabase },
  };
  const nav = {
    serviceWorker: opts.noSw
      ? undefined
      : { getRegistrations: () => Promise.resolve([{ unregister }, { unregister }]) },
  };
  const sessionStorage =
    opts.storage === 'throws'
      ? {
          getItem: () => {
            throw new Error('denied');
          },
          setItem: () => {
            throw new Error('denied');
          },
        }
      : { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
  new Function('window', 'navigator', 'sessionStorage', 'caches', 'location', SCRIPT)(win, nav, sessionStorage, win.caches, {
    reload,
  });
  const settle = () => new Promise((r) => setTimeout(r, 0));
  return { handlers, unregister, deleteCache, reload, deleteDatabase, store, settle };
}

const scriptFailed = { target: { tagName: 'SCRIPT' } };

describe('recover.js (stale page after a release)', () => {
  it('drops the service workers and file caches, then reloads, when a script fails to load', async () => {
    const p = page();
    p.handlers.get('error')!(scriptFailed);
    await p.settle();
    expect(p.unregister).toHaveBeenCalledTimes(2);
    expect(p.deleteCache).toHaveBeenCalledTimes(2);
    expect(p.reload).toHaveBeenCalledTimes(1);
  });

  it('also heals a missing lazy chunk (vite:preloadError)', async () => {
    const p = page();
    p.handlers.get('vite:preloadError')!({});
    await p.settle();
    expect(p.reload).toHaveBeenCalledTimes(1);
  });

  it('ignores a failed image or other non-script resource', async () => {
    const p = page();
    p.handlers.get('error')!({ target: { tagName: 'IMG' } });
    p.handlers.get('error')!({ target: undefined });
    await p.settle();
    expect(p.reload).not.toHaveBeenCalled();
    expect(p.unregister).not.toHaveBeenCalled();
  });

  it('reloads only once per tab session, so a really broken host cannot cause a reload loop', async () => {
    const p = page();
    p.handlers.get('error')!(scriptFailed);
    await p.settle();
    p.handlers.get('error')!(scriptFailed);
    p.handlers.get('vite:preloadError')!({});
    await p.settle();
    expect(p.reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload at all when it cannot remember that it already did (no storage: loop risk)', async () => {
    const p = page({ storage: 'throws' });
    p.handlers.get('error')!(scriptFailed);
    await p.settle();
    expect(p.reload).not.toHaveBeenCalled();
  });

  it('still reloads where there is no service worker or no Cache API', async () => {
    const p = page({ noSw: true, noCaches: true });
    p.handlers.get('error')!(scriptFailed);
    await p.settle();
    expect(p.reload).toHaveBeenCalledTimes(1);
  });

  it("never touches the person's data (IndexedDB)", async () => {
    const p = page();
    p.handlers.get('error')!(scriptFailed);
    await p.settle();
    expect(p.deleteDatabase).not.toHaveBeenCalled();
    expect(SCRIPT).not.toMatch(/indexedDB|localStorage/);
  });
});

describe('recover.js wiring', () => {
  const html = readFileSync('index.html', 'utf8');

  it('is loaded as a plain same-origin script before the app module (the CSP allows no inline script)', () => {
    const recover = html.indexOf('<script src="/recover.js"></script>');
    const app = html.indexOf('type="module"');
    expect(recover).toBeGreaterThan(-1);
    expect(app).toBeGreaterThan(recover);
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
  });

  it('is cleared once the app has mounted, so the next release can heal the same tab again', () => {
    expect(readFileSync('src/main.tsx', 'utf8')).toContain("sessionStorage.removeItem('emidnote.recover')");
    expect(SCRIPT).toContain("'emidnote.recover'");
  });
});

describe('sw-rescue.js (pages already stuck on the boot screen)', () => {
  const rescue = readFileSync('public/sw-rescue.js', 'utf8');

  function worker(pages: { url: string; navigate: () => Promise<unknown> }[], hadOlderWorker = true) {
    const listeners = new Map<string, (e: { waitUntil: (p: Promise<unknown>) => void }) => void>();
    const self = {
      addEventListener: (t: string, fn: (e: { waitUntil: (p: Promise<unknown>) => void }) => void) => listeners.set(t, fn),
      skipWaiting: vi.fn(),
      registration: { active: hadOlderWorker ? {} : null },
      clients: { claim: vi.fn(() => Promise.resolve()), matchAll: vi.fn(() => Promise.resolve(pages)) },
    };
    new Function('self', rescue)(self);
    return { self, listeners };
  }

  it('takes over at once instead of waiting for an "Update" click the stuck page cannot show', () => {
    const w = worker([]);
    w.listeners.get('install')!({ waitUntil: () => undefined });
    expect(w.self.skipWaiting).toHaveBeenCalled();
  });

  it('claims the open pages and reloads each one, and one that refuses does not stop the others', async () => {
    const ok = vi.fn(() => Promise.resolve());
    const bad = vi.fn(() => Promise.reject(new Error('gone')));
    const w = worker([
      { url: 'https://emidnote.app/', navigate: bad },
      { url: 'https://emidnote.app/review', navigate: ok },
    ]);
    w.listeners.get('install')!({ waitUntil: () => undefined });
    let done: Promise<unknown> = Promise.resolve();
    w.listeners.get('activate')!({ waitUntil: (p) => (done = p) });
    await done;
    expect(w.self.clients.claim).toHaveBeenCalled();
    expect(bad).toHaveBeenCalled();
    expect(ok).toHaveBeenCalled();
  });

  it('does not claim or reload anyone on a first visit (no older worker: nothing can be stuck)', async () => {
    const nav = vi.fn(() => Promise.resolve());
    const w = worker([{ url: 'https://emidnote.app/', navigate: nav }], false);
    w.listeners.get('install')!({ waitUntil: () => undefined });
    let done: Promise<unknown> = Promise.resolve();
    w.listeners.get('activate')!({ waitUntil: (p) => (done = p) });
    await done;
    expect(w.self.clients.claim).not.toHaveBeenCalled();
    expect(nav).not.toHaveBeenCalled();
  });

  it('is wired into the generated service worker, and is not itself precached', () => {
    const cfg = readFileSync('vite.config.ts', 'utf8');
    expect(cfg).toContain("importScripts: ['/sw-rescue.js']");
    expect(cfg).toContain("globIgnores: ['sw-rescue.js']");
  });
});

describe('recover.js: worker chunk failure', () => {
  it('heals on the emidnote:recover event the import raises when the PDF reader cannot load', async () => {
    const p = page();
    p.handlers.get('emidnote:recover')!({});
    await p.settle();
    expect(p.unregister).toHaveBeenCalledTimes(2);
    expect(p.deleteCache).toHaveBeenCalledTimes(2);
    expect(p.reload).toHaveBeenCalledTimes(1);
  });
});
