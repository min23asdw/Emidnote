/**
 * A two-stage Sankey (sources → the USD account → uses) as plain geometry, for the PDF's money-flow page (spec §7.6
 * item 3). Numbers here only size shapes; the amounts printed next to them stay decimal strings.
 */

export interface FlowItem {
  key: string;
  label: string;
  value: number;
}

export interface Box {
  key: string;
  label: string;
  value: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SankeyGeometry {
  left: Box[];
  middle: Box;
  right: Box[];
  /** Closed outlines, one per link, from the outer node to the middle one. */
  bands: { key: string; side: 'L' | 'R'; points: { x: number; y: number }[] }[];
}

export interface SankeyBox {
  width: number;
  height: number;
  /** x of the left column, the middle node and the right column. */
  columns: [number, number, number];
  nodeWidth: number;
  gap: number;
}

const STEPS = 16;
const MIN_H = 1;

function curve(x0: number, y0: number, x1: number, y1: number): { x: number; y: number }[] {
  const mx = (x0 + x1) / 2;
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i <= STEPS; i++) {
    const t = i / STEPS;
    const u = 1 - t;
    // Cubic Bézier with both control points at mid x: a horizontal S.
    const x = u * u * u * x0 + 3 * u * u * t * mx + 3 * u * t * t * mx + t * t * t * x1;
    const y = u * u * u * y0 + 3 * u * u * t * y0 + 3 * u * t * t * y1 + t * t * t * y1;
    pts.push({ x, y });
  }
  return pts;
}

function column(items: readonly FlowItem[], x: number, box: SankeyBox, scale: number): Box[] {
  const shown = items.filter((i) => i.value > 0).map((i) => ({ ...i, h: Math.max(i.value * scale, MIN_H) }));
  const used = shown.reduce((s, i) => s + i.h, 0) + box.gap * Math.max(shown.length - 1, 0);
  let y = (box.height - used) / 2;
  return shown.map(({ h, ...i }) => {
    const b: Box = { ...i, x, y, w: box.nodeWidth, h };
    y += h + box.gap;
    return b;
  });
}

export function sankeyLayout(
  sources: readonly FlowItem[],
  uses: readonly FlowItem[],
  middleLabel: string,
  box: SankeyBox,
): SankeyGeometry | null {
  const inTotal = sources.reduce((s, i) => s + Math.max(i.value, 0), 0);
  const outTotal = uses.reduce((s, i) => s + Math.max(i.value, 0), 0);
  const total = Math.max(inTotal, outTotal);
  if (!(total > 0)) return null;
  const count = Math.max(sources.filter((i) => i.value > 0).length, uses.filter((i) => i.value > 0).length);
  // Each node is at least MIN_H tall; reserve that so many tiny items can't push a column past the box (review).
  const scale = Math.max(box.height - box.gap * Math.max(count - 1, 0) - count * MIN_H, 0) / total;
  const left = column(sources, box.columns[0], box, scale);
  const right = column(uses, box.columns[2], box, scale);
  const mh = total * scale;
  const middle: Box = {
    key: 'account',
    label: middleLabel,
    value: total,
    x: box.columns[1],
    y: (box.height - mh) / 2,
    w: box.nodeWidth,
    h: mh,
  };
  const bands: SankeyGeometry['bands'] = [];
  let mIn = middle.y;
  for (const b of left) {
    const top = curve(b.x + b.w, b.y, middle.x, mIn);
    const bottom = curve(middle.x, mIn + b.h, b.x + b.w, b.y + b.h);
    bands.push({ key: b.key, side: 'L', points: [...top, ...bottom] });
    mIn += b.h;
  }
  let mOut = middle.y;
  for (const b of right) {
    const top = curve(middle.x + middle.w, mOut, b.x, b.y);
    const bottom = curve(b.x, b.y + b.h, middle.x + middle.w, mOut + b.h);
    bands.push({ key: b.key, side: 'R', points: [...top, ...bottom] });
    mOut += b.h;
  }
  return { left, middle, right, bands };
}
