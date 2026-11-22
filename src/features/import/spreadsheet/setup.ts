import type { ImportTemplate } from '@/domain/importTemplate';
import { guessMapping, headerNames, type OwnHeaders } from './guessMapping';
import { cellText } from './parseNumber';
import { REQUIRED_FIELDS, type Cell, type FieldId, type FormatSettings, type Grid, type Mapping } from './types';
import { matchTemplate, templateFormat, templateMapping } from './templates';

export const DEFAULT_FORMAT: FormatSettings = { dateFormat: 'auto', decimal: 'auto', sideMap: {} };

const isBlank = (row: readonly Cell[]): boolean => row.every((c) => cellText(c).trim() === '');

/** The header row defaults to the first row that has anything in it. */
export const firstNonEmptyRow = (rows: Grid): number =>
  Math.max(
    0,
    rows.findIndex((r) => !isBlank(r)),
  );

export interface Setup {
  headers: string[];
  mapping: Mapping;
  format: FormatSettings;
  /** The saved template that matched this file's headers, if any. */
  template?: ImportTemplate;
}

/** Mapping and format for a header row: a saved template made for the same headers, else guessed from the names. */
export function setupFor(rows: Grid, headerRow: number, own: OwnHeaders, templates: readonly ImportTemplate[]): Setup {
  const headers = headerNames(rows[headerRow] ?? []);
  const template = matchTemplate(templates, headers);
  if (template) {
    return { headers, mapping: templateMapping(template, headers.length), format: templateFormat(template), template };
  }
  return { headers, mapping: guessMapping(headers, own), format: DEFAULT_FORMAT };
}

/** Put `field` on column `col` (or clear the column when `field` is undefined). A field and a column are used once. */
export function assignColumn(mapping: Mapping, col: number, field: FieldId | undefined): Mapping {
  const next = Object.fromEntries(Object.entries(mapping).filter(([f, c]) => c !== col && f !== field)) as Mapping;
  return field ? { ...next, [field]: col } : next;
}

export const fieldOfColumn = (mapping: Mapping, col: number): FieldId | undefined =>
  (Object.entries(mapping).find(([, c]) => c === col)?.[0] as FieldId | undefined) ?? undefined;

export const missingRequired = (mapping: Mapping): FieldId[] => REQUIRED_FIELDS.filter((f) => mapping[f] === undefined);

/** Up to `n` non-empty values from a column, so the user can see what it holds. */
export function sampleValues(data: Grid, col: number, n = 3): string[] {
  const out: string[] = [];
  for (const row of data) {
    const text = cellText(row[col] ?? null).trim();
    if (text) out.push(text.length > 40 ? `${text.slice(0, 40)}…` : text);
    if (out.length === n) break;
  }
  return out;
}
