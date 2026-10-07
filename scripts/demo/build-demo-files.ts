/**
 * Writes the demo's Dime! confirmation notes (fake data only) to src/features/demo/files/. The tour imports them into
 * the demo database with the real import pipeline, so every page shows what an import of real notes would show.
 * The folder is not in git: `predev` and `prebuild` run this (about a second), so a fresh clone builds as before.
 *
 *   npm run demo:files
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildNote } from '../../tests/fixtures/dimeFixture';
import { osNote } from '../../tests/fixtures/cases';
import { DEMO_NOTES } from '../../src/features/demo/demoNotes';

const OUT = path.resolve(import.meta.dirname, '../../src/features/demo/files');

async function main(): Promise<void> {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  for (const n of DEMO_NOTES) {
    const spec = osNote(n.note, n.rows);
    // Review case F on purpose: the row total in baht misprinted by 0.10, the summary agreeing with it.
    const built = n.misprint
      ? (() => {
          const row = spec.rows[0]!;
          const bad = (Number(row.total[1].replace(/,/g, '')) + 0.1).toFixed(2);
          return {
            ...spec,
            rows: [{ ...row, total: [row.total[0], bad] as [string, string] }],
            summary: { ...spec.summary, buy: bad },
          };
        })()
      : spec;
    const bytes = await buildNote(built);
    const name = `Dime_offshore_confirmationNote_${n.note.inv}.pdf`;
    fs.writeFileSync(path.join(OUT, name), bytes);
  }
  console.log(`demo notes: ${DEMO_NOTES.length} files in ${path.relative(process.cwd(), OUT)}`);
}

await main();
