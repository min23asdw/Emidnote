// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Count how often each page module is evaluated; the real pages are far too heavy for a unit test.
const loaded = vi.hoisted(() => [] as string[]);
vi.mock('@/features/import/ImportPage', () => (loaded.push('/import'), {}));
vi.mock('@/features/transactions/TransactionsPage', () => (loaded.push('/transactions'), {}));
vi.mock('@/features/review/ReviewPage', () => (loaded.push('/review'), {}));
vi.mock('@/features/tax/TaxPage', () => (loaded.push('/tax'), {}));
vi.mock('@/features/settings/SettingsPage', () => (loaded.push('/settings'), {}));
vi.mock('@/features/experimental/ExperimentalPage', () => (loaded.push('/experimental'), {}));
vi.mock('@/features/legal/LegalPage', () => (loaded.push('/legal'), {}));

import { prefetchRoute, prefetchWhenIdle, resetPrefetchForTests, shouldSkipIdlePrefetch } from '@/app/routeLoaders';

const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => resetPrefetchForTests());
afterEach(() => vi.unstubAllGlobals());

describe('shouldSkipIdlePrefetch', () => {
  it('prefetches when the connection is unknown or fast', () => {
    expect(shouldSkipIdlePrefetch(undefined)).toBe(false);
    expect(shouldSkipIdlePrefetch({ effectiveType: '4g' })).toBe(false);
    expect(shouldSkipIdlePrefetch({ effectiveType: '3g', saveData: false })).toBe(false);
  });

  it('skips on data saver and on 2G-class links', () => {
    expect(shouldSkipIdlePrefetch({ saveData: true, effectiveType: '4g' })).toBe(true);
    expect(shouldSkipIdlePrefetch({ effectiveType: '2g' })).toBe(true);
    expect(shouldSkipIdlePrefetch({ effectiveType: 'slow-2g' })).toBe(true);
  });
});

describe('prefetchRoute', () => {
  it('ignores paths without a lazy page (the Dashboard is in the main bundle)', async () => {
    const before = loaded.length;
    prefetchRoute('/');
    prefetchRoute('/nope');
    await settle();
    expect(loaded.length).toBe(before);
  });

  it('loads a page module once, however often its link is hovered', async () => {
    prefetchRoute('/legal');
    prefetchRoute('/legal');
    await settle();
    expect(loaded.filter((p) => p === '/legal')).toEqual(['/legal']);
  });
});

describe('prefetchWhenIdle', () => {
  it('loads the pages one per idle callback, in order', async () => {
    const queue: Array<() => void> = [];
    vi.stubGlobal('requestIdleCallback', (cb: () => void) => queue.push(cb));
    prefetchWhenIdle(['/review', '/tax']);
    expect(queue).toHaveLength(1);

    queue.shift()!();
    await settle();
    expect(loaded).toContain('/review');
    expect(loaded).not.toContain('/tax');
    expect(queue).toHaveLength(1);

    queue.shift()!();
    await settle();
    expect(loaded).toContain('/tax');
    expect(queue).toHaveLength(0);
  });

  it('does nothing with data saver on', () => {
    const ric = vi.fn();
    vi.stubGlobal('requestIdleCallback', ric);
    vi.stubGlobal('navigator', { connection: { saveData: true } });
    prefetchWhenIdle(['/settings']);
    expect(ric).not.toHaveBeenCalled();
  });
});
