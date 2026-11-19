import { describe, expect, it } from 'vitest';
import { buildKpiSummary, type KpiSummaryInput } from '@/features/dashboard/kpiSummaryModel';

const step = (key: string, value: number, total = false) => ({ key, value, total }) as never;

const base: KpiSummaryInput = {
  currency: 'THB',
  kpis: { invested: 1000, buys: 4, avgFx: 33 },
  bridge: {
    steps: [
      step('bought', 2000),
      step('sold', -1200),
      step('realized', 200),
      step('unrealized', 300),
      step('held', 1300, true),
      step('divGross', 100),
      step('wht', -15),
      step('total', 1385, true),
    ],
  },
  pnl: { held: [{ cost: 600 }, { cost: 400 }] },
  identity: { winRate: 0.75, sells: 4 },
  concentration: {
    weights: [
      { symbol: 'AAA', weight: 0.2 },
      { symbol: 'BBB', weight: 0.8 },
    ],
  },
  fxBot: [
    ['2026-01-01', 34],
    ['2026-02-01', 32],
  ],
  capital: { thb: [100, 200, 300], ccy: [3, 6, 9] },
};

describe('buildKpiSummary', () => {
  it('reads the bridge: total, gain over net invested, bought and sold', () => {
    const s = buildKpiSummary(base);
    expect(s.total).toBe(1385);
    expect(s.held).toBe(1300);
    expect(s.divNet).toBe(85);
    expect(s.divWht).toBe(15);
    expect(s.gain).toBe(585); // 200 + 300 + 85
    expect(s.gainPct).toBeCloseTo(0.585);
    expect(s.bought).toBe(2000);
    expect(s.sold).toBe(1200);
  });

  it('derives the per-card extras', () => {
    const s = buildKpiSummary(base);
    expect(s.unrealizedPct).toBeCloseTo(0.3); // 300 / (600 + 400)
    expect(s.avgBuy).toBe(500); // 2000 / 4
    expect(s.top).toEqual({ symbol: 'BBB', weight: 0.8 });
    expect(s.fxLast).toBe(32);
    expect(s.fxDiff).toBe(1); // paid 33 vs latest 32
    expect(s.winRate).toBe(0.75);
    expect(s.spark).toEqual([100, 200, 300]);
  });

  it('uses the trade-currency capital series in USD', () => {
    expect(buildKpiSummary({ ...base, currency: 'USD' }).spark).toEqual([3, 6, 9]);
  });

  it('falls back to value held without dividends and stays null-safe with no data', () => {
    const s = buildKpiSummary({
      ...base,
      kpis: { invested: 0, buys: 0, avgFx: null },
      bridge: null,
      pnl: { held: [] },
      identity: { winRate: null, sells: 0 },
      concentration: null,
      fxBot: [],
      capital: { thb: [], ccy: [] },
    });
    expect(s.total).toBeNull();
    expect(s.gain).toBe(0);
    expect(s.gainPct).toBeNull();
    expect(s.unrealizedPct).toBeNull();
    expect(s.avgBuy).toBeNull();
    expect(s.top).toBeNull();
    expect(s.fxDiff).toBeNull();
    expect(s.spark).toEqual([]);
  });

  it('downsamples a long capital series to at most 60 points, keeping the last', () => {
    const thb = Array.from({ length: 500 }, (_, i) => i);
    const s = buildKpiSummary({ ...base, capital: { thb, ccy: thb } });
    expect(s.spark.length).toBeLessThanOrEqual(60);
    expect(s.spark.at(-1)).toBe(499);
    expect(s.spark[0]).toBe(0);
  });
});
