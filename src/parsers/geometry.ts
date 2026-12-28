import type { RawItem, RawPage } from '@/domain/types';

export const SAME_LINE_DY = 2;

export interface Line {
  y: number;
  items: RawItem[];
}

/** Group items into reading lines (|Δy| < 2pt). For reading text only, never for assigning values (§4.1). */
export function groupLines(items: readonly RawItem[], tol = SAME_LINE_DY): Line[] {
  const lines: Line[] = [];
  for (const it of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const line = lines.find((l) => Math.abs(l.y - it.y) < tol);
    if (line) line.items.push(it);
    else lines.push({ y: it.y, items: [it] });
  }
  return lines.map((l) => ({ ...l, items: l.items.sort((a, b) => a.x - b.x) }));
}

export const centerX = (i: RawItem): number => i.x + i.w / 2;
export const rightX = (i: RawItem): number => i.x + i.w;

export function findLabel(page: RawPage, label: string | RegExp, minX = -Infinity): RawItem | undefined {
  return page.items.find((i) => i.x >= minX && (typeof label === 'string' ? i.str === label : label.test(i.str)));
}

export interface LabelValueOptions {
  /** Values sit above the English label's baseline, by up to this many points (spec §4.2: 10). */
  maxAbove?: number;
  /** Lowest x a value may start at; defaults to the label's right edge. */
  minX?: number;
}

/**
 * Label-anchored extraction (spec §4.2/§4.4): the value is the item in the label's value column (right of the
 * label, left of the next item on the label's baseline) with y in [labelY − 10, labelY], closest to labelY.
 */
export function valueForLabel(
  page: RawPage,
  label: RawItem,
  accept: (s: string) => boolean,
  opts: LabelValueOptions = {},
): RawItem | undefined {
  return labelWindow(page, label, opts).filter((i) => accept(i.str))[0];
}

/** Every item in a label's value window, best first (the one closest to the label's baseline). Shared with the parse trace. */
export function labelWindow(page: RawPage, label: RawItem, { maxAbove = 10, minX }: LabelValueOptions = {}): RawItem[] {
  const left = minX ?? rightX(label) - 1;
  const next = page.items
    .filter((i) => i !== label && Math.abs(i.y - label.y) < SAME_LINE_DY && i.x > rightX(label))
    .sort((a, b) => a.x - b.x)[0];
  const right = next?.x ?? Infinity;
  return page.items
    .filter((i) => i !== label && i.x >= left && i.x < right && i.y >= label.y - maxAbove && i.y <= label.y)
    .sort((a, b) => b.y - a.y);
}

export function pageText(pages: readonly RawPage[]): string {
  return pages.map((p) => p.items.map((i) => i.str).join(' ')).join('\n');
}
