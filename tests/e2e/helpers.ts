import path from 'node:path';
import fs from 'node:fs';
import { expect, type Page } from '@playwright/test';

export const FIXTURE_DIR = path.resolve(import.meta.dirname, '.fixtures');
export const E2E_PASSWORD = '30041991';
export const OTHER_PASSWORD = '01011990';
export const reviewFixture = (name: string): string => fixture('review', name);

export const fixture = (...p: string[]): string => path.join(FIXTURE_DIR, ...p);
export const pdfFixtures = (): string[] =>
  fs
    .readdirSync(fixture('pdf'))
    .filter((f) => f.startsWith('Dime_'))
    .map((f) => fixture('pdf', f));
export const perfFixtures = (): string[] => fs.readdirSync(fixture('perf')).map((f) => fixture('perf', f));

/** Start from an empty database for every test. */
export async function freshApp(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    // the user's database and the tour's demo database
    for (const name of ['emidnote', 'emidnote-demo']) {
      await new Promise<void>((resolve) => {
        const req = indexedDB.deleteDatabase(name);
        req.onsuccess = req.onerror = req.onblocked = () => resolve();
      });
    }
    localStorage.clear();
    // The tour opens by itself on a first visit; tests start it themselves when they need it.
    localStorage.setItem('emidnote.tourSeen', 'true');
    // Auto-advance off: tests move through the tour at their own pace (one test turns it back on).
    localStorage.setItem('emidnote.tourAuto', 'false');
  });
  await page.reload();
}

export async function submitPassword(page: Page, password: string): Promise<void> {
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.locator('#pdf-password').fill(password);
  await dialog.locator('button[type=submit]').click();
}

/** Every string stored anywhere in IndexedDB and localStorage, for leak checks. */
export async function dumpStorage(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const out: string[] = [JSON.stringify({ ...localStorage })];
    const dbs = (await indexedDB.databases()).map((d) => d.name!).filter(Boolean);
    for (const name of dbs) {
      const db = await new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open(name);
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      for (const store of Array.from(db.objectStoreNames)) {
        const rows = await new Promise<unknown[]>((res) => {
          const r = db.transaction(store).objectStore(store).getAll();
          r.onsuccess = () => res(r.result as unknown[]);
        });
        out.push(JSON.stringify(rows, (_k, v) => (v instanceof Blob ? `[blob ${v.size}]` : v)));
      }
      db.close();
    }
    return out.join('\n');
  });
}
