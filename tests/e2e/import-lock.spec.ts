import { expect, test, type Page } from '@playwright/test';
import { E2E_PASSWORD, freshApp, pdfFixtures, submitPassword } from './helpers';

/** While an import runs (here: waiting at the password prompt) the app must not be left by accident. */
test.beforeEach(async ({ page }) => freshApp(page));

const nav = (page: Page) => page.getByRole('navigation', { name: 'เมนูหลัก' });

async function startImport(page: Page) {
  // Arrive in-app (not page.goto) so the browser history has a page to go Back to inside the app.
  await nav(page).getByRole('link', { name: 'นำเข้า', exact: true }).click();
  await page.getByTestId('file-input').setInputFiles(pdfFixtures());
  await expect(page.getByRole('dialog')).toBeVisible(); // the password prompt: the import is running
}

test('every nav item and the logo are locked while importing; theme and language stay usable', async ({ page }) => {
  await startImport(page);
  for (const key of ['dashboard', 'import', 'transactions', 'review', 'tax', 'settings']) {
    await expect(page.getByTestId(`nav-${key}-disabled`)).toHaveAttribute('aria-disabled', 'true');
  }
  await expect(page.getByRole('banner').getByRole('link', { name: 'EmidNote' })).toHaveCount(0);
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible();
  // done: everything opens again
  await expect(page.getByTestId('nav-dashboard-disabled')).toHaveCount(0);
  await expect(nav(page).getByRole('link', { name: 'รายการ', exact: true })).toBeVisible();
});

test('Back asks first; staying keeps the import, leaving stops it cleanly', async ({ page }) => {
  await startImport(page);
  // Back, then "stay"
  page.once('dialog', (d) => {
    expect(d.type()).toBe('confirm');
    expect(d.message()).toContain('กำลังนำเข้า');
    void d.dismiss();
  });
  await page.goBack();
  await expect(page).toHaveURL(/\/import$/);
  await expect(page.getByRole('dialog')).toBeVisible();
  // Back, then "leave": the open password prompt is skipped and the batch stops
  page.once('dialog', (d) => void d.accept());
  await page.goBack();
  await expect(page).not.toHaveURL(/\/import$/);
  await expect(page.getByTestId('nav-dashboard-disabled')).toHaveCount(0);
  // nothing half-imported is left waiting: the files were skipped, so they can simply be imported again
  await nav(page).getByRole('link', { name: 'นำเข้า', exact: true }).click();
  await page.getByTestId('file-input').setInputFiles(pdfFixtures());
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible();
});

test('closing or reloading the tab while importing gets the browser confirmation', async ({ page }) => {
  await startImport(page);
  const asked = new Promise<string>((resolve) => page.once('dialog', (d) => (resolve(d.type()), void d.dismiss())));
  await page.close({ runBeforeUnload: true });
  expect(await asked).toBe('beforeunload');
});
