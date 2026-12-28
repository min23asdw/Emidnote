import { compact, type Locale } from '@/features/dashboard/fmt';
import type { ChartTheme } from '@/features/dashboard/charts/theme';

/**
 * The look shared by the experimental charts: one legend style, bold ticker names on category axes, rounded bar ends
 * and green/red value labels at the bar ends, so every chart on the page reads the same way.
 */

/** Corner radius of a bar's free end. */
const RADIUS = 4;

/** Legend at the top with small rounded swatches; extra fields (data, type, itemGap) override. */
export function legendStyle(theme: ChartTheme, extra: Record<string, unknown> = {}) {
  return {
    top: 0,
    icon: 'roundRect',
    itemWidth: 12,
    itemHeight: 8,
    itemGap: 16,
    textStyle: { color: theme.fg },
    ...extra,
  };
}

/** A category axis of ticker names: bold, no line or ticks, the bars carry the eye. */
export function symbolAxis(theme: ChartTheme, data: readonly string[]) {
  return {
    type: 'category',
    data,
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: { color: theme.fg, fontWeight: 600, fontSize: 12 },
  };
}

/** Rounded corners on the end away from zero, for a bar along x (horizontal) or y (vertical). */
export function barRadius(value: number, horizontal: boolean): number[] {
  if (horizontal) return value >= 0 ? [0, RADIUS, RADIUS, 0] : [RADIUS, 0, 0, RADIUS];
  return value >= 0 ? [RADIUS, RADIUS, 0, 0] : [0, 0, RADIUS, RADIUS];
}

/** Rich text styles for signed value labels: `{up|…}`, `{down|…}`, and a muted `{sub|…}`. */
export function signedRich(theme: ChartTheme, upColor = theme.positive, downColor = theme.negative) {
  return {
    up: { color: upColor, fontWeight: 700, fontSize: 12, lineHeight: 16 },
    down: { color: downColor, fontWeight: 700, fontSize: 12, lineHeight: 16 },
    sub: { color: theme.muted, fontSize: 11, lineHeight: 14 },
  };
}

/** "+฿3.7K" / "−฿9.4K" with a real minus sign; `sym` is the currency sign. */
export function signedMoney(v: number, locale: Locale, sym = '฿'): string {
  return `${v >= 0 ? '+' : '−'}${sym}${compact(Math.abs(v), locale)}`;
}

/**
 * A label past the bar's end: right of a positive horizontal bar, left of a negative one (top/bottom if vertical).
 * Pass `text` as a function when it holds an amount: ECharts then asks for it at every draw, so mask mode (read by
 * the formatters as they run) applies without the chart's option being rebuilt.
 */
export function endLabel(value: number, horizontal: boolean, text: string | (() => string)) {
  const out = value >= 0;
  const style = out ? 'up' : 'down';
  return {
    show: true,
    position: horizontal ? (out ? 'right' : 'left') : out ? 'top' : 'bottom',
    distance: 6,
    formatter: typeof text === 'function' ? () => `{${style}|${text()}}` : `{${style}|${text}}`,
  };
}

/** Room on both ends of a value axis, so labels past the longest bars stay inside the grid. */
export const LABEL_ROOM = { boundaryGap: ['18%', '18%'] };
