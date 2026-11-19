import type { ChartTheme } from './theme';

/**
 * Fill patterns for bars and areas, so colour is never the only cue. A series' itemStyle decal is also drawn on its
 * legend icon (ECharts legend decal: 'inherit'), so chart and legend match.
 */
export type Decal = Readonly<Record<string, unknown>> | null;

const LINES = { symbol: 'rect', dashArrayX: [1, 0], dashArrayY: [2, 4] };

export const DECAL = {
  solid: null,
  dots: { symbol: 'circle', symbolSize: 0.6, dashArrayX: [[1, 5]], dashArrayY: [1, 5] },
  across: { ...LINES, rotation: 0 },
  diagUp: { ...LINES, rotation: Math.PI / 4 },
  diagDown: { ...LINES, rotation: -Math.PI / 4 },
  upright: { ...LINES, rotation: Math.PI / 2 },
} as const satisfies Record<string, Decal>;

/** The itemStyle / areaStyle part for a decal, drawn in the card colour over the series colour. */
export const decalStyle = (d: Decal, theme: ChartTheme): { decal?: Record<string, unknown> } =>
  d ? { decal: { ...d, color: theme.card } } : {};
