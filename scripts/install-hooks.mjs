// Copies versioned git hooks from scripts/hooks into .git/hooks.
// Runs on `npm install` via the "prepare" script. Copies instead of setting
// core.hooksPath so the graphify hooks already in .git/hooks keep working.
import { chmodSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join } from 'node:path';

const HOOKS_SRC = join('scripts', 'hooks');

function gitHooksDir() {
  try {
    return execSync('git rev-parse --git-path hooks', { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

function main() {
  if (process.env.CI || process.env.CF_PAGES) {
    console.log('install-hooks: CI detected, skipping');
    return;
  }
  const target = gitHooksDir();
  if (!target || !existsSync(target)) {
    console.log('install-hooks: no git hooks directory, skipping');
    return;
  }
  for (const name of readdirSync(HOOKS_SRC)) {
    const dest = join(target, name);
    // Strip CRLF: autocrlf checkouts on Windows would break the sh shebang.
    const body = readFileSync(join(HOOKS_SRC, name), 'utf8').replace(/\r\n/g, '\n');
    writeFileSync(dest, body);
    chmodSync(dest, 0o755);
    console.log(`install-hooks: installed ${name}`);
  }
}

main();
