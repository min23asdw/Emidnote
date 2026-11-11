/**
 * Tooltip placement for touch screens. ECharts draws the tooltip next to the pointer, which on a phone is under the
 * finger — and a tall stacked-bar tooltip covers the whole chart, so the user can't see where they're pointing (user
 * feedback: "popup มันขึ้นมาบังนิ้วเลย"). On touch the tooltip floats outside the chart, placed clear of the finger and
 * of the hand below it: above the finger, or beside it; when neither fits whole (a tall tooltip with the finger mid-
 * screen — user feedback: "กลางกราฟ ประมาณช่วง 40% - 60% ยังโดนบังอยู่"), wherever covers the least of finger and hand.
 */

/** Gap between the touch point and a tooltip above it, so the fingertip and the axis pointer line stay visible. */
const ABOVE_GAP = 36;
/** Gap between the touch point and a tooltip beside it: just past the fingertip. */
const SIDE_GAP = 24;
/** Half-width of the fingertip. Everything from just above the touch point down to the screen bottom is hand. */
const FINGER_R = 22;
/** Space kept from the screen edges. */
const EDGE = 8;

export interface Rect {
  left: number;
  top: number;
}

export interface Viewport {
  width: number;
  height: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, Math.max(lo, hi)));

/** Overlap length of [a0, a1] and [b0, b1]. */
const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

/**
 * Where to draw a tooltip of `size` for a touch at `point` (chart-local px), given the chart's on-screen rect.
 * Returns chart-local [x, y] as ECharts' `tooltip.position` callback expects.
 */
export function touchTooltipPosition(
  point: readonly [number, number],
  size: readonly [number, number],
  chart: Rect,
  viewport: Viewport,
): [number, number] {
  const [w, h] = size;
  // Work in screen coordinates, then convert back.
  const fx = chart.left + point[0];
  const fy = chart.top + point[1];
  const clampX = (x: number) => clamp(x, EDGE, viewport.width - w - EDGE);
  const clampY = (y: number) => clamp(y, EDGE, viewport.height - h - EDGE);

  // Beside the finger the tooltip rises from fingertip level, away from the palm.
  const sideY = clampY(fy + FINGER_R - h);
  const above: [number, number] = [clampX(fx - w / 2), clampY(fy - ABOVE_GAP - h)];
  const right: [number, number] = [clampX(fx + SIDE_GAP), sideY];
  const left: [number, number] = [clampX(fx - SIDE_GAP - w), sideY];
  // Above first (always in view of a hand coming from below), then the side with more room.
  const candidates = fx < viewport.width / 2 ? [above, right, left] : [above, left, right];

  // How much of the finger-and-hand area a tooltip at [x, y] would cover.
  const covered = ([x, y]: [number, number]) =>
    overlap(x, x + w, fx - FINGER_R, fx + FINGER_R) * overlap(y, y + h, fy - FINGER_R, viewport.height);

  // The first candidate that covers nothing wins; failing that, the one that covers least.
  const best = candidates.reduce((a, b) => (covered(b) < covered(a) ? b : a));
  return [best[0] - chart.left, best[1] - chart.top];
}

/** The slice of an ECharts axis-tooltip param this module reads. */
export interface AxisParam {
  marker?: unknown;
  seriesName?: string;
  axisValueLabel?: string;
  value?: unknown;
}

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c] ?? c);

/** The plotted number of a param: a plain value, or the last entry of a [x, y] pair. */
const plotted = (v: unknown): unknown => (Array.isArray(v) ? v[v.length - 1] : v);
const isEmpty = (v: unknown) => v === null || v === undefined || v === 0 || v === '-' || v === '';

/**
 * An axis-tooltip formatter for phones: a stacked month lists every series, mostly zeros, and the tall box has nowhere
 * to go but over the finger. Rows with nothing in them are left out (all of them kept if every row is empty).
 */
export function compactAxisTooltip(valueFormatter: (v: unknown) => string) {
  return (raw: AxisParam | AxisParam[]): string => {
    const params = Array.isArray(raw) ? raw : [raw];
    const filled = params.filter((p) => !isEmpty(plotted(p.value)));
    const rows = (filled.length ? filled : params).map(
      (p) =>
        `<div style="display:flex;justify-content:space-between;gap:12px;line-height:1.5">` +
        `<span>${typeof p.marker === 'string' ? p.marker : ''}${esc(p.seriesName ?? '')}</span>` +
        `<b style="font-variant-numeric:tabular-nums">${esc(valueFormatter(plotted(p.value)))}</b></div>`,
    );
    const head = params[0]?.axisValueLabel;
    return (head ? `<div style="margin-bottom:2px">${esc(head)}</div>` : '') + rows.join('');
  };
}

/** True on phones/tablets, where the pointer is a finger. */
export const isTouchPointer = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
