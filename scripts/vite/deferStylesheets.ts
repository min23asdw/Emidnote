import type { Plugin } from 'vite';

/** Marks the links `stylesReady()` (src/lib/stylesReady.ts) turns back into stylesheets. Keep the two in sync. */
export const APP_CSS_ATTR = 'data-app-css';

const STYLESHEET_LINK = /<link\b[^>]*\brel=["']?stylesheet["']?[^>]*>/gi;

/**
 * Turns every `<link rel="stylesheet">` into `<link rel="preload" as="style">`: the download starts just as early, but
 * it no longer blocks the first paint (the loading fish is styled inline). Other attributes (href, crossorigin) are
 * kept, so the stylesheet main.tsx adds later reuses the preloaded response.
 */
export function deferStylesheetLinks(html: string): string {
  return html.replace(STYLESHEET_LINK, (tag) =>
    tag.replace(/\brel=["']?stylesheet["']?/i, `rel="preload" as="style" ${APP_CSS_ATTR}`),
  );
}

/**
 * Build-only (the dev server injects CSS from JS). Runs after Vite has added its own CSS links. An inline `onload`
 * can't apply the stylesheet, because the CSP has no 'unsafe-inline' for scripts, so main.tsx does it instead.
 */
export function deferStylesheets(): Plugin {
  return {
    name: 'emidnote-defer-css',
    apply: 'build',
    transformIndexHtml: { order: 'post', handler: deferStylesheetLinks },
  };
}
