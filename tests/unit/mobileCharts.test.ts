import { describe, expect, it } from 'vitest';
import { capitalShown } from '@/features/dashboard/charts/CapitalBullet';
import type { ChartTheme } from '@/features/dashboard/charts/theme';
import { gainOption, type GainLine } from '@/features/experimental/GainByTicker';
import { timeAxis } from '@/features/experimental/PerfCharts';

/** The money-in and gain-per-ticker charts on a phone: fewer rows and lines, no scroll box inside the card. */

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

describe('money in vs back: rows drawn', () => {
  const rows = Array.from({ length: 15 }, (_, i) => `T${i}`);

  it('draws only the largest buys until "show all"', () => {
    expect(capitalShown(rows, 6, false)).toEqual(rows.slice(0, 6));
    expect(capitalShown(rows, 6, true)).toEqual(rows);
  });

  it('draws every row when there are fewer than the limit', () => {
    expect(capitalShown(rows.slice(0, 3), 12, false)).toEqual(rows.slice(0, 3));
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
