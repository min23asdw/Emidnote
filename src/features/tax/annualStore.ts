import { z } from 'zod';
import type { EmidDB } from '@/db/dexie';
import type { DimeAnnualSummary } from '@/domain/tax/annualSummary';
import { check, money } from './taxStore';

/** M9: the yearly totals copied from the Dime app, kept in kv as one record per year (backed up and sealed like kv). */
export const ANNUAL_KEY = 'tax.dimeAnnual';

const summarySchema = z.object({
  year: z.number().int().min(2000).max(2200),
  sentOutTHB: money.optional(),
  sentOutUSD: money.optional(),
  broughtInUSD: money.optional(),
  broughtInTHB: money.optional(),
  dividendGrossUSD: money.optional(),
  dividendWhtUSD: money.optional(),
  note: z.string().max(500).optional(),
});

/** Valid years only: one malformed entry (an old backup, a hand edit) is dropped on its own. */
function fromStored(value: unknown): Record<number, DimeAnnualSummary> {
  const list = Array.isArray(value) ? value : [];
  const out: Record<number, DimeAnnualSummary> = {};
  for (const item of list) {
    const r = summarySchema.safeParse(item);
    if (r.success) out[r.data.year] = r.data;
  }
  return out;
}

export async function readAnnualSummaries(db: EmidDB): Promise<Record<number, DimeAnnualSummary>> {
  return fromStored((await db.kv.get(ANNUAL_KEY))?.value);
}

/** Empty fields are left out, so "not entered" stays distinct from 0. Read–change–write in one transaction. */
export async function saveAnnualSummary(db: EmidDB, summary: DimeAnnualSummary): Promise<void> {
  const clean = Object.fromEntries(
    Object.entries(summary).filter(([, v]) => v !== '' && v !== undefined),
  ) as unknown as DimeAnnualSummary;
  const v = check(summarySchema, clean) as DimeAnnualSummary;
  await db.transaction('rw', db.kv, async () => {
    const all = fromStored((await db.kv.get(ANNUAL_KEY))?.value);
    const next = Object.values({ ...all, [v.year]: v }).sort((a, b) => a.year - b.year);
    await db.kv.put({ key: ANNUAL_KEY, value: next });
  });
}

export async function deleteAnnualSummary(db: EmidDB, year: number): Promise<void> {
  await db.transaction('rw', db.kv, async () => {
    const all = fromStored((await db.kv.get(ANNUAL_KEY))?.value);
    const next = Object.values(all).filter((s) => s.year !== year);
    await db.kv.put({ key: ANNUAL_KEY, value: next });
  });
}
