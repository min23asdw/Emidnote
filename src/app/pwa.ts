import { registerSW } from 'virtual:pwa-register';

/** registerType 'prompt' (spec §2): a new version waits until the user reloads; nothing is fetched from elsewhere. */
export function initPwa(onNeedRefresh: (update: () => void) => void): void {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return;
  const update = registerSW({
    onNeedRefresh: () => onNeedRefresh(() => void update(true)),
  });
}
