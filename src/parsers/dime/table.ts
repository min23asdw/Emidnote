import type { RawItem, RawPage, ValidationIssue } from '@/domain/types';
import { centerX } from '../geometry';

export interface ColumnSpec<K extends string> {
  key: K;
  /** English header text (exact, after normalization). Thai header lines are ignored. */
  header: string;
}

export interface Band<K extends string> {
  key: K;
  xStart: number;
  xEnd: number;
}

export interface TableLayout<K extends string> {
  bands: Band<K>[];
  /** Data rows start below this y (the last header line, e.g. `THB`). */
  headerBottom: number;
  /** Data rows end above this y (footer). */
  bodyBottom: number;
}

/** Footer (customer name, "Page x / y") starts at y ≈ 800 on A4 (842pt); spec §4.3 step 2 uses ≈ 790. */
export function footerTop(page: RawPage): number {
  const pageLabel = page.items.find((i) => /Page$/.test(i.str));
  const height = page.height ?? 842;
  return Math.min(pageLabel ? pageLabel.y - 8 : height - 52, height - 40);
}

/**
 * Spec §4.3 step 1: find the header anchors and build column bands from the midpoints between adjacent header
 * centres. Cells are later assigned by their own centre, which tolerates right-aligned numbers growing left.
 */
export function detectTable<K extends string>(
  page: RawPage,
  columns: readonly ColumnSpec<K>[],
  extraHeaderLines: readonly string[] = [],
): TableLayout<K> | undefined {
  const found: { key: K; item: RawItem }[] = [];
  for (const c of columns) {
    const item = page.items.find((i) => i.str === c.header);
    if (!item) return undefined;
    found.push({ key: c.key, item });
  }
  const sorted = [...found].sort((a, b) => centerX(a.item) - centerX(b.item));
  const bands = sorted.map((a, idx) => {
    const prev = sorted[idx - 1];
    const next = sorted[idx + 1];
    return {
      key: a.key,
      xStart: prev ? (centerX(prev.item) + centerX(a.item)) / 2 : -Infinity,
      xEnd: next ? (centerX(a.item) + centerX(next.item)) / 2 : Infinity,
    };
  });
  const headerTop = Math.min(...found.map((a) => a.item.y));
  // The header block also holds `CCY`/`THB` sub-headers and footnote digits (`1`); rows start below all of it.
  const headerExtras = page.items.filter(
    (i) => extraHeaderLines.includes(i.str) && i.y >= headerTop && i.y <= headerTop + 40,
  );
  const headerBottom = Math.max(...found.map((a) => a.item.y), ...headerExtras.map((i) => i.y));
  return { bands, headerBottom, bodyBottom: footerTop(page) };
}

export function bandOf<K extends string>(layout: TableLayout<K>, item: RawItem): K | undefined {
  const c = centerX(item);
  return layout.bands.find((b) => c >= b.xStart && c < b.xEnd)?.key;
}

export interface RowWindow {
  anchor: RawItem;
  yMin: number;
  yMax: number;
}

/**
 * Spec §4.3 step 3: a row is the band [anchorY − 12, anchorY + 12], narrowed to halfway towards the neighbouring
 * anchors. Ticker/CCY values sit ~4pt above the Order ID, MIC/THB values ~7pt below.
 */
export function rowWindows<K extends string>(
  page: RawPage,
  layout: TableLayout<K>,
  anchorKey: K,
  anchorRe: RegExp,
  halfHeight = 12,
): RowWindow[] {
  const anchors = page.items
    .filter((i) => i.y > layout.headerBottom + 2 && i.y < layout.bodyBottom)
    .filter((i) => bandOf(layout, i) === anchorKey && anchorRe.test(i.str))
    .sort((a, b) => a.y - b.y);
  return anchors.map((anchor, idx) => {
    const prev = anchors[idx - 1];
    const next = anchors[idx + 1];
    return {
      anchor,
      yMin: Math.max(anchor.y - halfHeight, prev ? (prev.y + anchor.y) / 2 : -Infinity, layout.headerBottom + 2),
      yMax: Math.min(anchor.y + halfHeight, next ? (anchor.y + next.y) / 2 : Infinity, layout.bodyBottom),
    };
  });
}

/** Items of one column inside a row window, top to bottom. */
export function cellItems<K extends string>(page: RawPage, layout: TableLayout<K>, row: RowWindow, key: K): RawItem[] {
  return page.items
    .filter((i) => i !== row.anchor && i.y >= row.yMin && i.y <= row.yMax && bandOf(layout, i) === key)
    .sort((a, b) => a.y - b.y || a.x - b.x);
}

export interface TableRows<T> {
  rows: T[];
  issues: ValidationIssue[];
  /** Data-row count per page, so multi-page tables can be checked. */
  rowsPerPage: Record<number, number>;
}

/**
 * Every row of the table. A page whose header is missing (a continuation page that does not repeat it) is read with
 * the column layout of the last page that had one, with rows starting at the top of the page. If a page still has
 * Order-ID-like content that yields no row, a P6 warning says so instead of dropping it silently.
 */
export function readTableRows<K extends string, T>(
  pages: readonly RawPage[],
  table: { columns: readonly ColumnSpec<K>[]; extraHeaderLines?: readonly string[]; anchorKey: K; anchorRe: RegExp },
  parseRow: (
    page: RawPage,
    layout: TableLayout<K>,
    row: RowWindow,
    lineIdx: number,
  ) => { tx?: T; issues: ValidationIssue[] },
): TableRows<T> {
  const out: TableRows<T> = { rows: [], issues: [], rowsPerPage: {} };
  let lastBands: Band<K>[] | undefined;
  for (const page of pages) {
    const detected = detectTable(page, table.columns, table.extraHeaderLines);
    if (detected) lastBands = detected.bands;
    const layout: TableLayout<K> | undefined =
      detected ?? (lastBands ? { bands: lastBands, headerBottom: -Infinity, bodyBottom: footerTop(page) } : undefined);
    const windows = layout ? rowWindows(page, layout, table.anchorKey, table.anchorRe) : [];
    let read = 0;
    for (const row of windows) {
      const r = parseRow(page, layout!, row, out.rows.length);
      out.issues.push(...r.issues);
      if (r.tx) {
        out.rows.push(r.tx);
        read += 1;
      }
    }
    if (read) out.rowsPerPage[page.page] = (out.rowsPerPage[page.page] ?? 0) + read;
    // Only an order id inside the Order ID column counts: a note's terms page has 4+ digit numbers (years, phone
    // numbers) elsewhere. Without any header the document has no rows at all and already fails V8.
    const anchorBand = !detected ? layout?.bands.find((b) => b.key === table.anchorKey) : undefined;
    const inAnchorColumn = (i: RawItem): boolean =>
      !!anchorBand && centerX(i) >= anchorBand.xStart && centerX(i) < anchorBand.xEnd && table.anchorRe.test(i.str);
    if (read === 0 && anchorBand && page.items.some(inAnchorColumn)) {
      out.issues.push({
        rule: 'P6',
        level: 'WARN',
        message: `page ${page.page}: table header not found and no rows could be read; rows may be missing`,
        details: { page: String(page.page) },
      });
    }
  }
  return out;
}
