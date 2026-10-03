import { formatDate, formatDec } from '@/lib/format';
import { TX_COLUMNS, type TxColumn } from '@/export/columns';
import type { TxRow } from '@/export/txRows';

/** Pixel width of a text in a given CSS font; `null` where no canvas exists (tests, SSR). */
export type Measure = (text: string, font: 'cell' | 'bold' | 'small' | 'header') => number;

const PAD = 24 + 2; // px-3 on both sides + border
const MIN = 56;
const MAX = 360;
const SORT_ICON = 16;
const BADGE_PAD = 16; // px-2
const CANDIDATES = 5;

export function canvasMeasure(): Measure | null {
  if (typeof document === 'undefined') return null;
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return null;
  const family = getComputedStyle(document.body).fontFamily || 'sans-serif';
  const fonts = {
    cell: `400 14px ${family}`,
    bold: `500 14px ${family}`,
    small: `400 12px ${family}`,
    header: `500 12px ${family}`,
  };
  const cache = new Map<string, number>();
  return (text, font) => {
    const key = `${font}|${text}`;
    let w = cache.get(key);
    if (w === undefined) {
      ctx.font = fonts[font];
      w = ctx.measureText(text).width;
      cache.set(key, w);
    }
    return w;
  };
}

/** The few longest strings: measuring every one of 20,000 values is wasted work. */
function longest(values: Iterable<string>): string[] {
  const top: string[] = [];
  for (const v of new Set(values)) {
    if (top.length < CANDIDATES) top.push(v);
    else {
      const i = top.findIndex((x) => x.length < v.length);
      if (i >= 0) top[i] = v;
    }
  }
  return top;
}

/** The decimal string that prints widest: most integer digits, then a minus sign. */
function widestNumber(rows: readonly TxRow[], key: keyof TxRow): string | null {
  let best: string | null = null;
  let bestLen = -1;
  for (const r of rows) {
    const v = r[key];
    if (typeof v !== 'string' || v === '') continue;
    const dot = v.indexOf('.');
    const len = dot < 0 ? v.length : dot;
    if (len > bestLen) {
      best = v;
      bestLen = len;
    }
  }
  return best;
}

function contentWidth(
  col: TxColumn,
  rows: readonly TxRow[],
  m: Measure,
  locale: 'th' | 'en',
  label: (key: string) => string,
): number {
  const max = (xs: string[], font: Parameters<Measure>[1]) => Math.max(0, ...xs.map((x) => m(x, font)));
  switch (col.key) {
    case 'symbol': {
      // ticker (medium weight) + MIC in small type
      const best = longest(rows.map((r) => `${r.symbol}|${r.exchangeMic}`));
      return Math.max(
        0,
        ...best.map((s) => {
          const [sym = '', mic = ''] = s.split('|');
          return m(sym, 'bold') + (mic ? 4 + m(mic, 'small') : 0);
        }),
      );
    }
    case 'type': {
      const badge = max([...new Set(rows.map((r) => r.type))], 'small') + BADGE_PAD;
      return badge + (rows.some((r) => r.excludedReason) ? 4 + 24 : 0);
    }
    case 'check': {
      const states = [...new Set(rows.map((r) => r.check))].map((c) => label(`check.${c}`));
      const edited = rows.some((r) => r.manualOverride) ? 4 + 12 : 0;
      return max(states, 'small') + BADGE_PAD + 16 + edited;
    }
  }
  if (col.kind === 'date') {
    // Month names differ in width; the widest month decides.
    const dates = [...new Set(rows.map((r) => r[col.key] as string))].slice(0, 400);
    return max(
      dates.map((d) => formatDate(d, locale)),
      'cell',
    );
  }
  if (col.kind === 'num') {
    const v = widestNumber(rows, col.key);
    return v === null ? 0 : m(formatDec(v, col.places), 'cell');
  }
  return max(longest(rows.map((r) => String(r[col.key] ?? ''))), 'cell');
}

/**
 * Width of every column from its content and header (auto-fit). Content wider than MAX is cut with an ellipsis and a
 * tooltip; the user can still drag a column wider.
 */
export function fitWidths(
  rows: readonly TxRow[],
  m: Measure | null,
  locale: 'th' | 'en',
  label: (key: string) => string,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const col of TX_COLUMNS) {
    if (!m || rows.length === 0) {
      out[col.key] = col.width;
      continue;
    }
    const header = m(label(`col.${col.key}`), 'header') + SORT_ICON + 4;
    const content = contentWidth(col, rows, m, locale, label);
    out[col.key] = Math.round(Math.min(MAX, Math.max(MIN, header, content) + PAD));
  }
  return out;
}
