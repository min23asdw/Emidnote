// ONE-OFF rescue release. Pages opened before a release can be stuck on the boot screen: their service worker serves the
// old index.html, which points at script files the new release deleted. The browser still looks for a new sw.js on every
// visit, without running any of the app's code, so this worker takes over at once (instead of waiting for the "Update"
// click, which the stuck page can never show) and reloads the pages it now controls: they then get the new index.html
// from the new precache. A reload is safe, the data lives in IndexedDB. Remove the importScripts line in vite.config.ts
// (and this file) once the stuck pages have had time to pick it up, so updates wait for the user again (spec §2).
// True when an older worker is already running: this is an upgrade, so the open pages may be stuck. On a first visit
// there is no older worker, nothing can be stuck, and the page must not be reloaded under the person.
let upgrading = false;

self.addEventListener('install', () => {
  upgrading = Boolean(self.registration.active);
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // First visit: behave as before (the page is controlled from its next load). Only an upgrade takes over now.
      if (!upgrading) return;
      await self.clients.claim();
      const pages = await self.clients.matchAll({ type: 'window' });
      await Promise.all(pages.map((page) => page.navigate(page.url).catch(() => undefined)));
    })(),
  );
});
