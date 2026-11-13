/** Set by the build (scripts/vite/deferStylesheets.ts) on the CSS preloads in index.html. */
const PRELOADS = 'link[rel="preload"][as="style"][data-app-css]';

/** Don't keep the app from mounting forever if a stylesheet never answers. */
const MAX_WAIT_MS = 5000;

function apply(doc: Document, preload: HTMLLinkElement, maxWaitMs: number): Promise<void> {
  const href = preload.getAttribute('href') ?? '';
  const existing = [...doc.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].some(
    (l) => l.getAttribute('href') === href,
  );
  if (!href || existing) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    // Must match the preload's mode, or the browser downloads the file again.
    if (preload.hasAttribute('crossorigin')) link.crossOrigin = preload.getAttribute('crossorigin') ?? '';
    const timer = setTimeout(resolve, maxWaitMs);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    // Properties set from JS, not inline attributes: the CSP allows these.
    link.onload = done;
    // A failed stylesheet still lets the app mount, unstyled rather than blank.
    link.onerror = done;
    doc.head.append(link);
  });
}

/**
 * Turns the build's non-blocking CSS preloads into stylesheets and resolves once they have loaded, so the first React
 * render never shows unstyled. Resolves at once in dev, where there are no preloads.
 */
export async function stylesReady(doc: Document = document, maxWaitMs: number = MAX_WAIT_MS): Promise<void> {
  const preloads = [...doc.querySelectorAll<HTMLLinkElement>(PRELOADS)];
  await Promise.all(preloads.map((p) => apply(doc, p, maxWaitMs)));
}
