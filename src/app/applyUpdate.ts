/** How long the new worker gets to take over after the "update" click before the page steps in itself. */
export const TAKE_OVER_MS = 3000;
/** The shorter wait after nudging a worker that was still waiting. */
const NUDGE_MS = 2000;

export interface UpdateDeps {
  /** Asks the waiting worker to take over (the plugin's `updateServiceWorker`). It resolves as soon as it has asked. */
  send(): Promise<void>;
  /** The page's service-worker registration, once known. */
  registration(): Pick<ServiceWorkerRegistration, 'update' | 'waiting'> | undefined;
  /** Resolves true if a new worker took control within `ms`, false if the time ran out. */
  tookOver(ms: number): Promise<boolean>;
  reload(): void;
}

/**
 * The "Update" button. The plugin only posts SKIP_WAITING and relies on a later `controlling` event to reload, so when
 * the message finds no waiting worker (a newer release replaced it, another tab already updated, a hard reload left
 * the page uncontrolled) nothing happens and the button looks dead until the user reloads by hand. This asks, waits,
 * asks once more after looking for the newest worker, and then reloads the page itself: the data lives in IndexedDB,
 * so a reload is always safe.
 */
export async function applyUpdate(d: UpdateDeps): Promise<void> {
  const first = d.tookOver(TAKE_OVER_MS);
  await d.send();
  if (!(await first)) {
    const reg = d.registration();
    // Offline or the server is down: fall through to the reload, which serves what the page already has.
    await reg?.update().catch(() => undefined);
    const waiting = reg?.waiting;
    if (waiting) {
      const second = d.tookOver(NUDGE_MS);
      waiting.postMessage({ type: 'SKIP_WAITING' });
      await second;
    }
  }
  d.reload();
}

/** `tookOver` for a real browser: a `controllerchange` before the time is up. */
export const controllerTookOver = (ms: number): Promise<boolean> =>
  new Promise((resolve) => {
    const sw = navigator.serviceWorker;
    const done = (took: boolean) => {
      clearTimeout(timer);
      sw.removeEventListener('controllerchange', onChange);
      resolve(took);
    };
    const onChange = () => done(true);
    const timer = setTimeout(() => done(false), ms);
    sw.addEventListener('controllerchange', onChange);
  });
