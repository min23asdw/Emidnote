// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useAfterIdle } from '@/lib/useAfterIdle';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('useAfterIdle', () => {
  it('starts false and turns true after the fallback delay when requestIdleCallback is missing', () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestIdleCallback', undefined);
    const { result } = renderHook(() => useAfterIdle());
    expect(result.current).toBe(false);
    act(() => vi.advanceTimersByTime(200));
    expect(result.current).toBe(true);
  });

  it('uses requestIdleCallback with the timeout, and cancels it on unmount', () => {
    let fire: (() => void) | undefined;
    const ric = vi.fn((cb: () => void) => ((fire = cb), 7));
    const cancel = vi.fn();
    vi.stubGlobal('requestIdleCallback', ric);
    vi.stubGlobal('cancelIdleCallback', cancel);

    const { result, unmount } = renderHook(() => useAfterIdle(900));
    expect(ric).toHaveBeenCalledWith(expect.any(Function), { timeout: 900 });
    expect(result.current).toBe(false);
    act(() => fire?.());
    expect(result.current).toBe(true);

    unmount();
    // Already true: no pending callback is left to cancel.
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('cancels a pending idle callback when unmounted early', () => {
    const cancel = vi.fn();
    vi.stubGlobal('requestIdleCallback', vi.fn(() => 3));
    vi.stubGlobal('cancelIdleCallback', cancel);
    const { unmount } = renderHook(() => useAfterIdle());
    unmount();
    expect(cancel).toHaveBeenCalledWith(3);
  });
});
