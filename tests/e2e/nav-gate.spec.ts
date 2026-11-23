import { expect, test, type Page } from '@playwright/test';
import { DEMO_NOTES } from '../../src/features/demo/demoNotes';
import { E2E_PASSWORD, freshApp, pdfFixtures, submitPassword } from './helpers';

/** The demo note with the misprinted total: the one item Review has to decide. */
const MISPRINT_INV = DEMO_NOTES.find((n) => n.misprint)!.note.inv;
const TOURED = ['transactions', 'review', 'tax'] as const;

test.beforeEach(async ({ page }) => freshApp(page));

/** Row counts of the user's own database, read straight from IndexedDB. */
async function ownCounts(page: Page): Promise<{ documents: number; transactions: number }> {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const r = indexedDB.open('emidnote');
        r.onerror = () => reject(r.error);
        r.onsuccess = () => {
          const db = r.result;
          if (!db.objectStoreNames.contains('documents')) {
            db.close();
            resolve({ documents: 0, transactions: 0 });
            return;
          }
          const tx = db.transaction(['documents', 'transactions']);
          const d = tx.objectStore('documents').count();
          const t = tx.objectStore('transactions').count();
          tx.oncomplete = () => {
            db.close();
            resolve({ documents: d.result, transactions: t.result });
          };
        };
      }),
  );
}

test('before any import, Transactions, Review and Tax open on demo data under a demo band', async ({ page }) => {
  const nav = page.getByRole('navigation', { name: 'เมนูหลัก' });
  for (const key of TOURED) {
    // open, marked as a demo in the navigation
    await expect(page.getByTestId(`nav-${key}-disabled`)).toHaveCount(0);
    await expect(page.getByTestId(`nav-${key}-demo`)).toHaveText('ตัวอย่าง');
  }
  await nav.getByRole('link', { name: /รายการ/ }).click();
  await expect(page.getByTestId('demo-banner')).toContainText('กำลังดูข้อมูลตัวอย่าง');
  await expect(page.getByTestId('tx-count')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('NVDA').first()).toBeVisible();

  await nav.getByRole('link', { name: /ตรวจทาน/ }).click();
  await expect(page.getByTestId('demo-banner')).toBeVisible();
  await expect(page.getByText(`Dime_offshore_confirmationNote_${MISPRINT_INV}.pdf`).first()).toBeVisible();

  await nav.getByRole('link', { name: /ภาษี/ }).click();
  await expect(page.getByTestId('demo-banner')).toBeVisible();
  await expect(page.getByTestId('tax-summary')).toBeVisible();
  await expect(page.getByTestId('tax-waterfall')).toContainText('฿720,000.00');

  // Dashboard, Import and Settings are the user's own: no band
  await nav.getByRole('link', { name: 'ตั้งค่า', exact: true }).click();
  await expect(page.getByTestId('demo-banner')).toHaveCount(0);

  // the demo never wrote to the user's database
  expect(await ownCounts(page)).toEqual({ documents: 0, transactions: 0 });
});

test('editing the demo stays in the demo, and "restart" brings it back', async ({ page }) => {
  await page.goto('/tax');
  await expect(page.getByTestId('tax-summary')).toBeVisible({ timeout: 30_000 });
  const step = page.getByTestId('step-year');
  if ((await step.getAttribute('open')) === null) await step.locator('summary').first().click();
  await page.getByTestId('tax-days').fill('100');
  await expect(page.getByTestId('tax-year-status')).toHaveAttribute('data-status', 'saved');
  await expect(page.getByTestId('step-year').locator('summary')).toContainText('100');
  expect(await ownCounts(page)).toEqual({ documents: 0, transactions: 0 });

  await page.getByTestId('demo-reset').click();
  await expect(page.getByTestId('step-year').locator('summary')).toContainText('365', { timeout: 30_000 });
});

test('after an import the pages show the user own data, without the band', async ({ page }) => {
  await page.goto('/tax');
  await expect(page.getByTestId('tax-summary')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('demo-import').click();
  await expect(page).toHaveURL(/\/import$/);
  await page.getByTestId('file-input').setInputFiles(pdfFixtures());
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible();
  for (const key of TOURED) await expect(page.getByTestId(`nav-${key}-demo`)).toHaveCount(0);
  await page.getByRole('link', { name: 'รายการ', exact: true }).first().click();
  await expect(page.getByTestId('demo-banner')).toHaveCount(0);
  await expect(page.getByTestId('tx-count')).toBeVisible();
  // the fixtures' trades, not the demo's
  await expect(page.getByText('NVDA')).toHaveCount(0);
});
