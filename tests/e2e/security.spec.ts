import { MASK_GLYPHS } from '../../src/lib/maskState';
import { expect, test, type Page } from '@playwright/test';
import { brokenTotal } from '../fixtures/cases';
import { E2E_PASSWORD, freshApp, pdfFixtures, reviewFixture, submitPassword } from './helpers';

/**
 * Spec §13 M8: lock/unlock works, and the data in IndexedDB is unreadable while encryption is on. Mask mode blurs
 * amounts. Runs on the production build, so the workers (Dashboard, Tax) get the key the way users' do.
 */

const PASS = 'synthetic e2e passphrase';

/** Every row of every store, read with the raw IndexedDB API (no Dexie, no key), as text. */
async function rawDump(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open('emidnote');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const stores = [...db.objectStoreNames];
    const tx = db.transaction(stores, 'readonly');
    const all = await Promise.all(
      stores.map(
        (s) =>
          new Promise<unknown[]>((res) => {
            const r = tx.objectStore(s).getAll();
            r.onsuccess = () => res(r.result as unknown[]);
          }),
      ),
    );
    db.close();
    return JSON.stringify(all, (_k, v) =>
      v instanceof Uint8Array ? `<${v.length} bytes>` : v instanceof Blob ? `<blob ${v.type}>` : v,
    );
  });
}

/** A few values the user would not want readable: an amount and a file name from the imported notes. */
async function secrets(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((res) => {
      const r = indexedDB.open('emidnote');
      r.onsuccess = () => res(r.result);
    });
    const get = (s: string) =>
      new Promise<Record<string, unknown>[]>((res) => {
        const r = db.transaction(s).objectStore(s).getAll();
        r.onsuccess = () => res(r.result as Record<string, unknown>[]);
      });
    const [tx, docs] = await Promise.all([get('transactions'), get('documents')]);
    db.close();
    const t = tx[0] as { total: { thb: string }; units: string };
    return [t.total.thb, t.units, String(docs[0]!.fileName)];
  });
}

async function importNotes(page: Page) {
  await page.goto('/import');
  await page.getByTestId('file-input').setInputFiles(pdfFixtures());
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible();
}

async function enable(page: Page) {
  await page.goto('/settings#encryption');
  await page.getByTestId('encryption-pass').fill(PASS);
  await page.getByTestId('encryption-again').fill(PASS);
  await expect(page.getByTestId('encryption-on')).toBeDisabled(); // not before the acknowledgement
  await page.getByTestId('encryption-ack').check();
  await page.getByTestId('encryption-on').click();
  await expect(page.getByTestId('encryption-off')).toBeVisible({ timeout: 60_000 });
}

test.beforeEach(async ({ page }) => {
  await freshApp(page);
});

test('encryption at rest: unreadable in IndexedDB, locked after reload, opens with the passphrase', async ({
  page,
}) => {
  await importNotes(page);
  const plain = await secrets(page);
  const before = await rawDump(page);
  for (const s of plain) expect(before).toContain(s);

  await enable(page);
  const sealed = await rawDump(page);
  for (const s of plain) expect(sealed, s).not.toContain(s);
  expect(sealed).toContain('__sealed');
  expect(sealed).toContain('<blob application/x-emidnote-sealed>');
  expect(sealed).not.toContain('<blob application/pdf>');

  // A reload forgets the key: nothing renders but the lock screen.
  await page.reload();
  await expect(page.getByTestId('lock-screen')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'เมนูหลัก' })).toHaveCount(0);
  await page.getByTestId('vault-pass').fill('not the passphrase');
  await page.getByTestId('vault-unlock').click();
  await expect(page.getByTestId('vault-wrong')).toBeVisible();
  await page.getByTestId('vault-pass').fill(PASS);
  await page.getByTestId('vault-unlock').click();
  await expect(page.getByTestId('lock-screen')).toHaveCount(0);

  // Pages and workers read through the key: Dashboard (worker), Transactions (main thread), Tax (worker).
  const nav = page.getByRole('navigation', { name: 'เมนูหลัก' });
  await nav.getByRole('link', { name: 'ภาพรวม', exact: true }).click();
  await expect(page.getByTestId('kpi-strip')).toBeVisible();
  await page.goto('/transactions');
  // a client-side reload asks again; unlock once more
  await page.getByTestId('vault-pass').fill(PASS);
  await page.getByTestId('vault-unlock').click();
  await expect(page.locator('[data-testid=tx-row], [data-testid=tx-card]').first()).toBeVisible();
  await nav.getByRole('link', { name: 'ภาษี', exact: true }).click();
  await expect(page.getByTestId('tax-summary')).toBeVisible();

  // Lock from the header.
  await page.getByTestId('vault-lock').click();
  await expect(page.getByTestId('lock-screen')).toBeVisible();
});

test('with encryption on, new imports are sealed and a stored PDF still opens in Review', async ({ page }) => {
  await enable(page);
  await page.goto('/import');
  // A full navigation is a reload: unlock first.
  await page.getByTestId('vault-pass').fill(PASS);
  await page.getByTestId('vault-unlock').click();
  await page
    .getByTestId('file-input')
    .setInputFiles([reviewFixture(`Dime_offshore_confirmationNote_${brokenTotal.taxInvoiceNo}.pdf`)]);
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible();
  const raw = await rawDump(page);
  expect(raw).not.toContain(`Dime_offshore_confirmationNote_${brokenTotal.taxInvoiceNo}.pdf`);
  expect(raw).not.toContain('<blob application/pdf>');

  await page
    .getByRole('link', { name: /ตรวจทาน/ })
    .first()
    .click();
  await page.locator('[data-testid=issue-row][data-kind=F]').first().click();
  const detail = page.getByTestId('issue-detail');
  await detail.getByTestId('evidence').getByRole('button', { name: 'เปิด PDF' }).click();
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('pdf-highlight')).toBeVisible();
});

test('turning encryption off writes the data back in the clear', async ({ page }) => {
  await importNotes(page);
  const plain = await secrets(page);
  await enable(page);
  await page.getByTestId('encryption-off').click();
  await expect(page.getByTestId('encryption-on')).toBeVisible({ timeout: 60_000 });
  const after = await rawDump(page);
  for (const s of plain) expect(after).toContain(s);
  expect(after).not.toContain('__sealed');
  await page.reload();
  await expect(page.getByTestId('lock-screen')).toHaveCount(0);
});

test('forgotten passphrase: everything can still be wiped from the lock screen', async ({ page }) => {
  await importNotes(page);
  await enable(page);
  await page.reload();
  await page.getByText('ลืมรหัสผ่าน?').click();
  await expect(page.getByTestId('vault-wipe')).toBeDisabled();
  await page.getByTestId('vault-wipe-confirm').fill('DELETE');
  await page.getByTestId('vault-wipe').click();
  await expect(page.getByRole('navigation', { name: 'เมนูหลัก' })).toBeVisible();
  await expect(page.getByTestId('lock-screen')).toHaveCount(0);
});

const GLYPH = new RegExp(`[${MASK_GLYPHS}]`, 'u');
const MONEY_MASK = new RegExp(`฿[${MASK_GLYPHS}]{3},[${MASK_GLYPHS}]{3}`, 'u');

test('mask mode: glyph placeholders on the Dashboard, Transactions and Sales, blur elsewhere, kept after a reload', async ({ page }) => {
  await importNotes(page);
  await page.goto('/');
  const invested = page.getByTestId('kpi-invested');
  await expect(invested).not.toContainText(GLYPH);
  await page.getByTestId('mask-toggle').click();
  await expect(page.getByTestId('mask-toggle')).toHaveAttribute('aria-pressed', 'true');
  // Dashboard: fixed placeholders instead of amounts, nothing blurred, so the layout reads (user feedback).
  await expect(invested).toContainText(MONEY_MASK);
  await expect(page.getByTestId('kpi-buys')).toContainText(GLYPH);
  expect(await invested.evaluate((el) => getComputedStyle(el).filter)).toBe('none');
  await page.reload();
  await expect(page.getByTestId('kpi-invested')).toContainText(MONEY_MASK);

  // Transactions: glyph placeholders too, in the table and the flow summary, nothing blurred.
  await page.getByRole('navigation', { name: 'เมนูหลัก' }).getByRole('link', { name: 'รายการ', exact: true }).click();
  const cell = page.locator('[data-testid=tx-row] .num').first();
  await expect(cell).toContainText(GLYPH);
  await expect(cell).not.toContainText(/[0-9]/);
  // The list keeps each number's real shape (digits, commas, point): compared with the real text once unmasked.
  const shape = (text: string) => text.replace(/[0-9]/g, '#').replace(new RegExp(`[${MASK_GLYPHS}]`, 'gu'), '#');
  const maskedShape = shape(await cell.innerText());
  await expect(page.getByTestId('tx-sum')).not.toContainText(/[0-9]{1,3},[0-9]{3}/);
  expect(await cell.evaluate((el) => getComputedStyle(el).filter)).toBe('none');

  // Sales and cost view: the same placeholders, and not a real amount left in the DOM for dev tools to read.
  await page.goto('/transactions?view=sales');
  const years = page.getByTestId('sales-years');
  await expect(years).toContainText(GLYPH);
  await expect(page.locator('main')).not.toContainText(/[฿$]-?[0-9]/);
  const figure = years.locator('.num').first();
  expect(await figure.evaluate((el) => getComputedStyle(el).filter)).toBe('none');
  // Real shape here too: a baht amount keeps its commas and two decimals.
  const g = `[${MASK_GLYPHS}]`;
  await expect(years).toContainText(new RegExp(`฿${g}{1,3}(,${g}{3})*\\.${g}{2}`, 'u'));

  // Other pages (Tax): amounts blurred lightly, not replaced.
  await page.getByRole('navigation', { name: 'เมนูหลัก' }).getByRole('link', { name: 'ภาษี', exact: true }).click();
  await expect(page.getByTestId('tax-summary')).toBeVisible({ timeout: 30_000 });
  const blurred = page.locator('[data-testid=tax-summary] .num').first();
  await expect(blurred).toBeVisible();
  expect(await blurred.evaluate((el) => getComputedStyle(el).filter)).toContain('blur(5px)');

  await page.getByTestId('mask-toggle').click();
  expect(await blurred.evaluate((el) => getComputedStyle(el).filter)).toBe('none');
  await page.getByRole('navigation', { name: 'เมนูหลัก' }).getByRole('link', { name: 'รายการ', exact: true }).click();
  await expect(cell).toContainText(/[0-9]/);
  expect(shape(await cell.innerText())).toBe(maskedShape);
  await page.getByRole('navigation', { name: 'เมนูหลัก' }).getByRole('link', { name: 'ภาพรวม', exact: true }).click();
  await expect(page.getByTestId('kpi-invested')).not.toContainText(GLYPH);
});

test('settings reports whether workers get the CSP', async ({ page }) => {
  await page.goto('/settings');
  // `vite preview` sends no headers, so here the probe must say so (Netlify/Cloudflare apply public/_headers).
  await expect(page.getByTestId('worker-csp-status')).toHaveAttribute('data-state', 'open');
});
