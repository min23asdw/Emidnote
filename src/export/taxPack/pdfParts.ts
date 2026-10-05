import type { Content, ContentTable, CustomTableLayout, TableCell } from 'pdfmake/interfaces';
import { formatDec } from '@/lib/format';
import type { DecStr, ISODate } from '@/domain/types';
import { breakThai } from '../thaiText';

/** Building blocks of the tax-pack PDF: Thai-safe text, numbers, dates and the one table style. */

export const COLORS = {
  primary: '#0F766E',
  headerText: '#FFFFFF',
  rule: '#CBD5E1',
  zebra: '#F1F5F9',
  muted: '#475569',
  warn: '#C2410C',
  warnFill: '#FFF7ED',
  danger: '#B91C1C',
} as const;

/** A4 portrait with these margins leaves 523 pt for content. */
export const PAGE_MARGINS: [number, number, number, number] = [36, 56, 36, 54];
export const CONTENT_WIDTH = 595.28 - PAGE_MARGINS[0] - PAGE_MARGINS[2];

/** Thai text with word-break hints (see thaiText.ts). */
export const th = (s: string): string => breakThai(s);

/** "1,234.56"; "–" when there is no value. */
export const num = (v: DecStr | null | undefined, places = 2): string => formatDec(v, places);

/** Short date for tables: 05/01/2568 (Buddhist era, spec §10.4). */
export function shortDate(iso: ISODate | null | undefined): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '–';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${Number(y) + 543}`;
}

export const TABLE_LAYOUT: CustomTableLayout = {
  hLineWidth: (i, node) => (i === 0 || i === 1 || i === node.table.body.length ? 0.8 : 0.4),
  vLineWidth: () => 0,
  hLineColor: (i) => (i <= 1 ? COLORS.primary : COLORS.rule),
  fillColor: (row) => (row === 0 ? COLORS.primary : row % 2 === 0 ? COLORS.zebra : null),
  paddingLeft: () => 3,
  paddingRight: () => 3,
  paddingTop: () => 2,
  paddingBottom: () => 2,
};

export type Align = 'left' | 'right' | 'center';

export interface Column {
  head: string;
  width: number | '*' | 'auto';
  align?: Align;
}

/** Numbers and codes must not wrap mid-way; text cells wrap at Thai word boundaries. */
export function cell(text: string, align: Align = 'left', extra: Partial<Record<string, unknown>> = {}): TableCell {
  return { text: align === 'right' ? text : th(text), alignment: align, noWrap: align === 'right', ...extra };
}

/**
 * A table whose header row repeats on every page (spec §13 M7). `fontSize` is small enough that the widest table
 * fits A4 portrait; an e2e/unit check measures every glyph against the margins.
 */
export function table(
  columns: readonly Column[],
  rows: readonly TableCell[][],
  empty: string,
  fontSize = 7.5,
): Content {
  if (rows.length === 0) return { text: th(empty), italics: true, color: COLORS.muted, margin: [0, 2, 0, 8] };
  const head: TableCell[] = columns.map((c) => ({
    text: th(c.head),
    bold: true,
    color: COLORS.headerText,
    alignment: c.align ?? 'left',
  }));
  const node: ContentTable = {
    table: { headerRows: 1, widths: columns.map((c) => c.width), body: [head, ...rows], dontBreakRows: true },
    layout: TABLE_LAYOUT,
    fontSize,
    margin: [0, 2, 0, 10],
  };
  return node;
}

export function heading(text: string, id?: string): Content {
  return {
    text: th(text),
    style: 'h2',
    ...(id ? { id, tocItem: true } : {}),
    margin: [0, 6, 0, 6],
  } as Content;
}

export function para(text: string, extra: Record<string, unknown> = {}): Content {
  return { text: th(text), margin: [0, 0, 0, 6], ...extra } as Content;
}

export function note(text: string, tone: 'muted' | 'warn' = 'muted'): Content {
  return {
    table: { widths: ['*'], body: [[{ text: th(text), color: tone === 'warn' ? COLORS.warn : COLORS.muted }]] },
    layout: {
      hLineWidth: () => 0,
      vLineWidth: (i) => (i === 0 ? 2 : 0),
      vLineColor: () => (tone === 'warn' ? COLORS.warn : COLORS.rule),
      fillColor: () => (tone === 'warn' ? COLORS.warnFill : COLORS.zebra),
      paddingLeft: () => 6,
      paddingRight: () => 6,
      paddingTop: () => 4,
      paddingBottom: () => 4,
    },
    fontSize: 8.5,
    margin: [0, 2, 0, 8],
  };
}

/** Two-column label/amount list (summary, FTC, ภ.ง.ด.90). */
export function amountList(rows: readonly { label: string; value: string; bold?: boolean }[], head: [string, string]) {
  return table(
    [
      { head: head[0], width: '*' },
      { head: head[1], width: 120, align: 'right' },
    ],
    rows.map((r) => [cell(r.label, 'left', { bold: !!r.bold }), cell(r.value, 'right', { bold: !!r.bold })]),
    '',
    9.5,
  );
}
