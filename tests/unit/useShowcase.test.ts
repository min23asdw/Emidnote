// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useShowcase } from '@/features/experimental/useShowcase';
import { DWELL_MS, MIN_DWELL_MS } from '@/features/experimental/showcase';
import type { TrailItem } from '@/features/experimental/perfJobStore';

const item = (symbol: string, spark: number[] | null = [1, 2, 3]): TrailItem => ({
  symbol,
  source: 'NET',
  ...(spark ? { spark } : {}),
});
/** One dwell per act: each next timer is set by the effect after the render the last one caused. */
const step = (times: number, ms = DWELL_MS) => {
  for (let i = 0; i < times; i++) act(() => vi.advanceTimersByTime(ms));
};
const batch = (from: number, n: number) => Array.from({ length: n }, (_, i) => item(`S${from + i}`));

afterEach(() => {
  vi.useRealTimers();
});

describe('useShowcase', () => {
  it('waits for the first series, then shows it at once', () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ trail }) => useShowcase(trail), {
      initialProps: { trail: [] as TrailItem[] },
    });
    expect(result.current.pos).toBe(-1);
    rerender({ trail: [item('AAA')] });
    act(() => vi.advanceTimersByTime(0));
    expect(result.current.queue[result.current.pos]?.symbol).toBe('AAA');
    expect(result.current.dwell).toBe(DWELL_MS);
  });

  it('spreads a burst of 8 over a minute, 7.5 s each, then holds the last', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useShowcase(batch(0, 8)));
    act(() => vi.advanceTimersByTime(0));
    expect(result.current.pos).toBe(0);
    act(() => vi.advanceTimersByTime(DWELL_MS - 1));
    expect(result.current.pos).toBe(0);
    act(() => vi.advanceTimersByTime(1));
    expect(result.current.pos).toBe(1);
    step(6);
    expect(result.current.pos).toBe(7);
    step(10);
    expect(result.current.pos).toBe(7);
  });

  it('skips items without closes and a symbol seen before', () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ trail }) => useShowcase(trail), {
      initialProps: { trail: [item('US 10-02', null), item('AAA'), item('ONE', [5])] },
    });
    rerender({ trail: [item('AAA'), item('BBB')] });
    act(() => vi.advanceTimersByTime(0));
    expect(result.current.queue.map((i) => i.symbol)).toEqual(['AAA', 'BBB']);
  });

  it('moves faster through a long backlog, never below the floor', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useShowcase(batch(0, 40)));
    act(() => vi.advanceTimersByTime(0));
    expect(result.current.dwell).toBe(MIN_DWELL_MS);
  });
});
