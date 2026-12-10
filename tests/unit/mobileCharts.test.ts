import { describe, expect, it } from 'vitest';
import { capitalLayout } from '@/features/dashboard/charts/CapitalBullet';
import type { ChartTheme } from '@/features/dashboard/charts/theme';
import { gainOption, type GainLine } from '@/features/experimental/GainByTicker';
import { timeAxis } from '@/features/experimental/PerfCharts';

/** The money-in and gain-per-ticker charts on a phone: fewer rows and lines, the money-in box scrolls only after "show all". */

const theme: ChartTheme = {
  dark: false,
  fg: '#111',
  muted: '#888',
  border: '#ddd',
  card: '#fff',
  primary: '#063',
  accent: '#e90',
  positive: '#063',
  negative: '#c00',
  info: '#07b',
  palette: ['#0072B2', '#E69F00', '#009E73'],
};

describe('money in vs back: chart and box heights', () => {
  it('draws every row and clips the box to the largest buys, on a row edge', () => {
    // Desktop rows are 48px and the grid keeps 8px above and below.
    expect(capitalLayout(false, 44)).toEqual({ chart: 44 * 48 + 16, box: 12 * 48 + 16 });
    expect(capitalLayout(true, 44)).toEqual({ chart: 44 * 40 + 16, box: 6 * 40 + 16 });
  });

  it('shows the whole chart in the box when there are no more rows than the limit', () => {
    expect(capitalLayout(false, 12)).toEqual({ chart: 12 * 48 + 16, box: 12 * 48 + 16 });
  });

  it('keeps the usual chart height for a few rows', () => {
    const { chart, box } = capitalLayout(false, 2);
    expect(chart).toBe(box);
    expect(chart).toBeGreaterThan(2 * 48 + 16);
  });
});

describe('gain per ticker on a phone', () => {
  const lines: GainLine[] = ['A', 'B', 'C', 'D'].map((symbol, i) => ({
    symbol,
    values: [0, i * 10 - 15],
    last: i * 10 - 15,
  }));
  const input = {
    lines,
    picked: new Set(['A', 'D']),
    weeks: ['2026-11-30', '2026-12-07'],
    theme,
    locale: 'th' as const,
    colors: {},
    splitLine: null,
  };
  const names = (o: ReturnType<typeof gainOption>) => o.series.map((s) => s.name).filter((n) => n !== '__marks__');

  it('draws the grey context lines on a large screen', () => {
    expect(names(gainOption(input))).toEqual(['B', 'C', 'A', 'D']);
  });

  it('draws only the picked lines on a phone', () => {
    expect(names(gainOption({ ...input, phone: true }))).toEqual(['A', 'D']);
  });
});

describe('time axis', () => {
  it('drops colliding labels, and a phone asks for fewer', () => {
    expect(timeAxis(theme).axisLabel.hideOverlap).toBe(true);
    expect(timeAxis(theme, true)).toMatchObject({ splitNumber: 3 });
    expect(timeAxis(theme)).not.toHaveProperty('splitNumber');
  });
});
