// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferStylesheetLinks } from '../../scripts/vite/deferStylesheets';
import { stylesReady } from '@/lib/stylesReady';

const VITE_LINK = '<link rel="stylesheet" crossorigin href="/assets/index-abc.css">';

afterEach(() => {
  vi.useRealTimers();
  document.head.innerHTML = '';
});

describe('deferStylesheetLinks', () => {
  it('turns stylesheet links into marked style preloads, keeping href and crossorigin', () => {
    expect(deferStylesheetLinks(`<head>${VITE_LINK}</head>`)).toBe(
      '<head><link rel="preload" as="style" data-app-css crossorigin href="/assets/index-abc.css"></head>',
    );
  });

  it('leaves other links alone', () => {
    const html = '<link rel="modulepreload" href="/a.js"><link rel="manifest" href="/manifest.webmanifest">';
    expect(deferStylesheetLinks(html)).toBe(html);
  });
});

describe('stylesReady', () => {
  const preload = () => {
    document.head.innerHTML = deferStylesheetLinks(VITE_LINK);
  };
  const added = () => document.head.querySelector<HTMLLinkElement>('link[rel="stylesheet"]');

  it('resolves at once when there are no preloads (dev server)', async () => {
    await expect(stylesReady()).resolves.toBeUndefined();
    expect(added()).toBeNull();
  });

  it('adds the stylesheet with the same crossorigin mode and waits for it to load', async () => {
    preload();
    let done = false;
    const ready = stylesReady().then(() => (done = true));
    const link = added()!;
    expect(link.getAttribute('href')).toBe('/assets/index-abc.css');
    expect(link.getAttribute('crossorigin')).toBe('');
    await Promise.resolve();
    expect(done).toBe(false);
    link.onload?.(new Event('load'));
    await ready;
    expect(done).toBe(true);
  });

  it('still resolves when the stylesheet fails, so the app mounts', async () => {
    preload();
    const ready = stylesReady();
    added()!.onerror?.(new Event('error'));
    await expect(ready).resolves.toBeUndefined();
  });

  it('gives up waiting after the limit', async () => {
    vi.useFakeTimers();
    preload();
    const ready = stylesReady(document, 100);
    vi.advanceTimersByTime(100);
    await expect(ready).resolves.toBeUndefined();
  });

  it('does not add a second copy of a stylesheet that is already applied', async () => {
    preload();
    document.head.insertAdjacentHTML('beforeend', '<link rel="stylesheet" href="/assets/index-abc.css">');
    await stylesReady();
    expect(document.head.querySelectorAll('link[rel="stylesheet"]')).toHaveLength(1);
  });
});
