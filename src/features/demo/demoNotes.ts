import { samplePlan, type DemoNote } from './samplePlan';

/**
 * The demo portfolio (fake data only): what the demo confirmation notes contain. They come from the sample plan, the
 * same trades the Dashboard's "try with sample data" uses, so the note builder script and the tax records added after
 * the import tell the same story.
 */
export type { DemoNote, DemoRow } from './samplePlan';

export const DEMO_NOTES: DemoNote[] = samplePlan().map(({ note, rows, misprint }) => ({
  note,
  rows,
  ...(misprint ? { misprint } : {}),
}));
