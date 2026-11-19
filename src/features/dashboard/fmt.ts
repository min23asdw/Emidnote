import type { ChartTheme } from './charts/theme';
import { maskAxis, maskDigits, maskMoney, numbersMasked } from '@/lib/maskState';

export type Locale = 'th' | 'en';
const tag = (l: Locale) => (l === 'th' ? 'th-TH' : 'en-GB');

/** Intl formatters are costly to create; one per (locale, options) is kept. */
const formatters = new Map<string, Intl.NumberFormat>();
function nf(l: Locale, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${l}|${JSON.stringify(options)}`;
  let f = formatters.get(key);
  if (!f) {
    f = new Intl.NumberFormat(tag(l), options);
    formatters.set(key, f);
  }
  return f;
}

/** 1,234.56 (2 places). */
export const money = (v: number, l: Locale, places = 2) =>
  numbersMasked() ? maskMoney(v) : nf(l, { minimumFractionDigits: places, maximumFractionDigits: places }).format(v);

/** 12.3K / 1.2M for axes. */
export const compact = (v: number, l: Locale) =>
  numbersMasked() ? maskAxis(v) : nf(l, { notation: 'compact', maximumFractionDigits: 1 }).format(v);

/** 0.1234 → "12.3%". */
export const pct = (v: number | null, l: Locale, places = 1) =>
  v === null
    ? '–'
    : (numbersMasked() ? maskDigits : (x: string) => x)(
        nf(l, { style: 'percent', maximumFractionDigits: places, minimumFractionDigits: places }).format(v),
      );

/** "2026-03" → "มี.ค. 69" / "Mar 26". */
export function monthLabel(m: string, l: Locale): string {
  const d = new Date(`${m}-01T00:00:00Z`);
  return new Intl.DateTimeFormat(l === 'th' ? 'th-TH-u-ca-buddhist' : 'en-GB', {
    month: 'short',
    year: '2-digit',
    timeZone: 'UTC',
  }).format(d);
}

/** A day as "31 ส.ค. 69" / "31 Aug 26". */
export function dayLabel(d: string, l: Locale): string {
  return new Intl.DateTimeFormat(l === 'th' ? 'th-TH-u-ca-buddhist' : 'en-GB', {
    day: 'numeric',
    month: 'short',
    year: '2-digit',
    timeZone: 'UTC',
  }).format(new Date(`${d}T00:00:00Z`));
}

export const currencySymbol = (c: 'THB' | 'USD') => (c === 'THB' ? '฿' : '$');

/** Axis and tooltip styling shared by every chart. */
export function axisStyle(theme: ChartTheme) {
  return {
    axisLine: { lineStyle: { color: theme.border } },
    axisTick: { show: false },
    axisLabel: { color: theme.muted, fontSize: 11 },
    splitLine: { lineStyle: { color: theme.border, type: 'dashed' as const } },
  };
}

/**
 * Default tooltip value text: at most 2 decimals, so float sums don't print as "8,072.959999999999". Charts that pass
 * their own valueFormatter override it.
 */
export function tooltipValue(v: unknown): string {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return '–';
    return numbersMasked() ? maskMoney(v) : nf('en', { maximumFractionDigits: 2 }).format(v);
  }
  if (v === null || v === undefined) return '–';
  return Array.isArray(v) ? v.map(tooltipValue).join(', ') : String(v);
}

export function tooltipStyle(theme: ChartTheme) {
  return {
    backgroundColor: theme.card,
    borderColor: theme.border,
    textStyle: { color: theme.fg, fontSize: 12 },
    confine: true,
    valueFormatter: tooltipValue,
  };
}

/** Axis-label styling with a formatter. */
export const axisLabelFmt = <T>(theme: ChartTheme, formatter: (v: T) => string) => ({
  ...axisStyle(theme).axisLabel,
  formatter,
});

/** Tooltip for bar charts: one box per category, with the shadow pointer. */
export const shadowTooltip = (theme: ChartTheme) => ({
  ...tooltipStyle(theme),
  trigger: 'axis' as const,
  axisPointer: { type: 'shadow' as const },
});

/** Chart heights: shorter on phones (spec §6.1: 220–280px on mobile). */
export const chartHeight = (phone: boolean, desktop = 320) => (phone ? 240 : desktop);
