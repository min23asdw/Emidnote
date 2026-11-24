import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FETCH_TIMEOUT_MS, guardSignal, isOffline } from '@/features/experimental/fetchGuard';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('guardSignal', () => {
  beforeEach(() => vi.useFakeTimers());

  it('aborts after the timeout and says it was the timeout', () => {
    const g = guardSignal(undefined);
    expect(g.signal.aborted).toBe(false);
    vi.advanceTimersByTime(FETCH_TIMEOUT_MS);
    expect(g.signal.aborted).toBe(true);
    expect(g.timedOut()).toBe(true);
  });

  it('a user cancel aborts without counting as a timeout', () => {
    const user = new AbortController();
    const g = guardSignal(user.signal);
    user.abort();
    expect(g.signal.aborted).toBe(true);
    expect(g.timedOut()).toBe(false);
    vi.advanceTimersByTime(FETCH_TIMEOUT_MS);
    expect(g.timedOut()).toBe(false);
  });

  it('an already cancelled signal starts aborted', () => {
    const user = new AbortController();
    user.abort();
    expect(guardSignal(user.signal).signal.aborted).toBe(true);
  });

  it('release stops the timer', () => {
    const g = guardSignal(undefined);
    g.release();
    vi.advanceTimersByTime(FETCH_TIMEOUT_MS * 2);
    expect(g.signal.aborted).toBe(false);
  });
});

describe('isOffline', () => {
  it('follows navigator.onLine', () => {
    vi.stubGlobal('navigator', { onLine: false });
    expect(isOffline()).toBe(true);
    vi.stubGlobal('navigator', { onLine: true });
    expect(isOffline()).toBe(false);
  });
});
