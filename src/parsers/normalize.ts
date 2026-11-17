import type { RawItem, RawPage } from '@/domain/types';
import { SAME_LINE_DY } from './geometry';

const ZERO_WIDTH = /[\u200B-\u200D\u2060\uFEFF]/g;
const THAI_DIGITS = /[๐-๙]/g;

/** Spec §4.1 step 4: NFC, no zero-width chars, Thai digits → Arabic, single spaces. */
export function normalizeText(s: string): string {
  return s
    .normalize('NFC')
    .replace(ZERO_WIDTH, '')
    .replace(THAI_DIGITS, (c) => String(c.charCodeAt(0) - 0x0e50))
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizePages(pages: readonly RawPage[]): RawPage[] {
  return pages.map((p) => ({
    ...p,
    items: p.items.map((i) => ({ ...i, str: normalizeText(i.str) })).filter((i) => i.str.length > 0),
  }));
}

const NUMERIC_HEAD = /^[\d.,]/;
const NUMERIC_TAIL = /[\d,+-]$/;

/**
 * Join number fragments that pdf.js splits across font runs on one baseline, e.g. `26,443` + `.16 USD`
 * or `+` + `2,823.16` (spec §4.1, monthly statement). Only fragments that look numeric are joined, so
 * table columns and labels are never glued together.
 */
export function mergeSplitNumbers(items: readonly RawItem[]): RawItem[] {
  const sorted = [...items].sort((a, b) => a.y - b.y || a.x - b.x);
  const out: RawItem[] = [];
  for (const it of sorted) {
    const prev = out[out.length - 1];
    const gap = prev ? it.x - (prev.x + prev.w) : Infinity;
    const sameLine = prev !== undefined && Math.abs(prev.y - it.y) < SAME_LINE_DY;
    const fontSize = Math.max(prev?.h ?? 0, it.h, 1);
    if (sameLine && gap >= -0.5 && gap < 0.3 * fontSize && NUMERIC_TAIL.test(prev.str) && NUMERIC_HEAD.test(it.str)) {
      out[out.length - 1] = { ...prev, str: prev.str + it.str, w: it.x + it.w - prev.x };
    } else {
      out.push(it);
    }
  }
  return out;
}
