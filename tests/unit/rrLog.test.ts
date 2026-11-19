import { describe, expect, it } from 'vitest';
import { rrCoords, rrReturn } from '@/features/experimental/PerfRisk';

describe('risk-return log scale', () => {
  it('keeps the raw point in linear mode', () => {
    expect(rrCoords(0, -0.2, false)).toEqual([0, -0.2]);
  });
  it('plots 1 + return and drops zero volatility in log mode', () => {
    expect(rrCoords(0.3, -0.5, true)).toEqual([0.3, 0.5]);
    expect(rrCoords(0, 0.1, true)).toBeNull();
    expect(rrCoords(-0.1, 0.1, true)).toBeNull();
    expect(rrReturn(0.5, true)).toBe(-0.5);
    expect(rrReturn(0.5, false)).toBe(0.5);
  });
});
