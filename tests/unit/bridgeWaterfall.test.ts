import { describe, expect, it } from 'vitest';
import { signedCompact, waterfallLayout } from '@/features/dashboard/widgets/bridge';

const step = (key: string, value: number, total = false) => ({ key, value, total }) as never;

describe('bridge waterfall', () => {
  it('floats changes on the running total and stands subtotals on zero', () => {
    const l = waterfallLayout([
      step('bought', 1000),
      step('sold', -400),
      step('realized', 100),
      step('held', 700, true),
    ]);
    expect(l.base).toEqual([0, 600, 600, 0]);
    expect(l.size).toEqual([1000, 400, 100, 700]);
    expect(l.level).toEqual([1000, 600, 700, 700]);
  });

  it('draws a negative subtotal down from zero', () => {
    const l = waterfallLayout([step('sold', -300), step('held', -300, true)]);
    expect(l.base).toEqual([-300, -300]);
    expect(l.size).toEqual([300, 300]);
  });

  it('signs changes explicitly but not levels', () => {
    expect(signedCompact(1200, false, 'en')).toBe('+1.2k');
    expect(signedCompact(-300, false, 'en')).toBe('−300');
    expect(signedCompact(1200, true, 'en')).toBe('1.2k');
  });
});
