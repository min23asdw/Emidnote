/**
 * Real-file regression baseline (local only; needs the owner's private files, so it skips cleanly without them).
 *
 *   npm run harness:baseline   # run the harness and save its privacy-safe summary as the baseline
 *   npm run harness:check      # run the harness and fail with a readable diff when the summary differs
 *
 * The summary holds counts and a hash of the THB amounts only (see buildSummary in real-files.ts). Both files live in the
 * gitignored local-fixtures/out/.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '../..');
const OUT = path.join(ROOT, 'local-fixtures/out');
const SUMMARY = path.join(OUT, 'harness-summary.json');
const BASELINE = path.join(OUT, 'harness-baseline.json');
const MBOX = path.join(ROOT, 'docs/raw_mbox/Dime.mbox');

/** Flatten nested JSON into `a.b[0].c = value` lines so a diff names the exact number that moved. */
function flatten(v: unknown, prefix = '', out = new Map<string, string>()): Map<string, string> {
  if (Array.isArray(v)) {
    v.forEach((x, i) => {
      const named = x && typeof x === 'object' && typeof (x as { name?: unknown }).name === 'string';
      flatten(x, `${prefix}[${named ? (x as { name: string }).name : i}]`, out);
    });
  } else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) flatten(x, prefix ? `${prefix}.${k}` : k, out);
  } else out.set(prefix, String(v));
  return out;
}

function diff(saved: unknown, now: unknown): string[] {
  const a = flatten(saved);
  const b = flatten(now);
  const lines: string[] = [];
  for (const k of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    if (a.get(k) !== b.get(k)) lines.push(`  ${k}: ${a.get(k) ?? '(absent)'} -> ${b.get(k) ?? '(absent)'}`);
  }
  return lines;
}

function runHarness(): boolean {
  fs.rmSync(SUMMARY, { force: true });
  // Exit code 1 only means an acceptance number moved; the summary still says which.
  spawnSync(process.execPath, ['--import', 'tsx', path.join(ROOT, 'scripts/harness/real-files.ts')], {
    cwd: ROOT,
    stdio: 'ignore',
  });
  return fs.existsSync(SUMMARY);
}

function main(): number {
  const mode = process.argv[2];
  if (mode !== 'save' && mode !== 'check') {
    console.log('usage: baseline.ts save|check');
    return 2;
  }
  if (!fs.existsSync(MBOX)) {
    console.log('harness baseline: docs/raw_mbox/Dime.mbox not found, skipping (private files are local only)');
    return 0;
  }
  if (mode === 'check' && !fs.existsSync(BASELINE)) {
    console.log('harness baseline: no saved baseline yet, skipping. Create one with: npm run harness:baseline');
    return 0;
  }
  if (!runHarness()) {
    console.log('harness baseline: the harness crashed before writing a summary. Run: npm run harness');
    return 2;
  }
  const now = fs.readFileSync(SUMMARY, 'utf8');
  if (mode === 'save') {
    fs.copyFileSync(SUMMARY, BASELINE);
    console.log('harness baseline saved to local-fixtures/out/harness-baseline.json');
    return 0;
  }
  const changes = diff(JSON.parse(fs.readFileSync(BASELINE, 'utf8')), JSON.parse(now));
  if (!changes.length) {
    console.log('harness check: real-file results match the baseline');
    return 0;
  }
  console.log(`harness check: ${changes.length} difference(s) from the saved baseline (saved -> now)`);
  for (const l of changes) console.log(l);
  console.log('\nIf the change is intended, accept it with: npm run harness:baseline');
  return 1;
}

process.exitCode = main();
