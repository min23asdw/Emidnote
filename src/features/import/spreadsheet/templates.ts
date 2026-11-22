import { z } from 'zod';
import type { EmidDB } from '@/db/dexie';
import type { ImportTemplate } from '@/domain/importTemplate';
import { normalizeHeader } from './guessMapping';
import { FIELD_IDS, SIDE_CHOICES, type FieldId, type FormatSettings, type Mapping } from './types';

const sideChoice = z.enum(SIDE_CHOICES as [string, ...string[]]);

/** Templates come out of storage (and backups): checked before use, never trusted. */
const templateSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(80),
  headers: z.array(z.string()).max(500),
  mapping: z.record(z.string(), z.number().int().min(0).max(5000)),
  dateFormat: z.enum(['auto', 'DMY', 'MDY', 'YMD']),
  decimal: z.enum(['auto', '.', ',']),
  sideMap: z.record(z.string(), sideChoice),
  createdAt: z.string(),
});

export const headerSetKey = (headers: readonly string[]): string =>
  [...new Set(headers.map(normalizeHeader).filter(Boolean))].sort().join('\u0001');

export function toTemplate(
  name: string,
  headers: readonly string[],
  mapping: Mapping,
  format: FormatSettings,
  id: string,
  now: Date,
): ImportTemplate {
  return {
    id,
    name: name.trim().slice(0, 80),
    headers: [...headers],
    mapping: Object.fromEntries(Object.entries(mapping).filter(([, v]) => v !== undefined)) as Record<string, number>,
    dateFormat: format.dateFormat,
    decimal: format.decimal,
    sideMap: { ...format.sideMap },
    createdAt: now.toISOString(),
  };
}

/** A template's mapping, keeping only known fields and columns that exist in this file. */
export function templateMapping(t: ImportTemplate, columnCount: number): Mapping {
  const known = new Set<string>(FIELD_IDS);
  const used = new Set<number>();
  const out: Mapping = {};
  for (const [field, col] of Object.entries(t.mapping)) {
    if (!known.has(field) || col >= columnCount || used.has(col)) continue;
    out[field as FieldId] = col;
    used.add(col);
  }
  return out;
}

export function templateFormat(t: ImportTemplate): FormatSettings {
  return { dateFormat: t.dateFormat, decimal: t.decimal, sideMap: t.sideMap as FormatSettings['sideMap'] };
}

/** The first template made for the same set of headers. */
export const matchTemplate = (templates: readonly ImportTemplate[], headers: readonly string[]) => {
  const key = headerSetKey(headers);
  return templates.find((t) => headerSetKey(t.headers) === key);
};

export async function listTemplates(db: EmidDB): Promise<ImportTemplate[]> {
  const rows = await db.importTemplates.toArray();
  return rows
    .map((r) => templateSchema.safeParse(r))
    .flatMap((p) => (p.success ? [p.data as ImportTemplate] : []))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Saving under an existing name replaces that template. */
export async function saveTemplate(db: EmidDB, template: ImportTemplate): Promise<void> {
  const checked = templateSchema.parse(template);
  await db.transaction('rw', db.importTemplates, async () => {
    const same = await db.importTemplates.where('name').equals(checked.name).primaryKeys();
    await db.importTemplates.bulkDelete(same);
    await db.importTemplates.put(checked as ImportTemplate);
  });
}

export const deleteTemplate = (db: EmidDB, id: string): Promise<void> => db.importTemplates.delete(id);
