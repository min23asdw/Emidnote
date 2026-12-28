import { registerSW } from 'virtual:pwa-register';
import { applyUpdate, controllerTookOver } from './applyUpdate';

/** How often an open tab asks whether a new version was published, and the least time between two asks. */
const CHECK_EVERY = 60 * 60 * 1000;
const MIN_GAP = 5 * 60 * 1000;

/**
 * registerType 'prompt' (spec §2): a new version waits until the user chooses to update; nothing is fetched from
 * elsewhere. The browser only looks for a new service worker on a page load, so a tab left open since before a
 * release never heard of it: it also asks every hour and when the tab comes back into view. Returns a cleanup.
 */
export function initPwa(onNeedRefresh: (update: () => Promise<void>) => void): () => void {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return () => undefined;
  let registration: ServiceWorkerRegistration | undefined;
  let last = Date.now();
  const check = () => {
    if (!registration || document.visibilityState !== 'visible' || !navigator.onLine) return;
    if (Date.now() - last < MIN_GAP) return;
    last = Date.now();
    // Offline or the server is down: try again on the next tick.
    registration.update().catch(() => undefined);
  };
  const update = registerSW({
    onNeedRefresh: () =>
      onNeedRefresh(() =>
        applyUpdate({
          send: () => update(true),
          registration: () => registration,
          tookOver: controllerTookOver,
          reload: () => window.location.reload(),
        }),
      ),
    onRegisteredSW: (_url, r) => {
      registration = r;
    },
  });
  const timer = setInterval(check, CHECK_EVERY);
  document.addEventListener('visibilitychange', check);
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', check);
  };
}
