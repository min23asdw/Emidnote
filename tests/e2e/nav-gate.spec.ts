import { expect, test } from '@playwright/test';
import { E2E_PASSWORD, freshApp, pdfFixtures, submitPassword } from './helpers';

const GATED = ['transactions', 'review', 'tax'] as const;

test.beforeEach(async ({ page }) => freshApp(page));

test('Transactions, Review and Tax are disabled until something is imported, then open', async ({ page }) => {
  for (const key of GATED) {
    await expect(page.getByTestId(`nav-${key}-disabled`)).toHaveAttribute('aria-disabled', 'true');
    // opened by URL: an "import first" card instead of an empty page
    await page.goto(`/${key}`);
    await expect(page.getByTestId(`${key}-gate`)).toBeVisible();
    await expect(page.getByTestId(`${key}-gate`).getByRole('link')).toHaveAttribute('href', '/import');
  }
  // Dashboard, Import and Settings stay usable
  const nav = page.getByRole('navigation', { name: 'main' });
  await expect(nav.getByRole('link', { name: 'นำเข้า', exact: true })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'ตั้งค่า', exact: true })).toBeVisible();

  await page.goto('/import');
  await page.getByTestId('file-input').setInputFiles(pdfFixtures());
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible();
  for (const key of GATED) await expect(page.getByTestId(`nav-${key}-disabled`)).toHaveCount(0);
  await page.getByRole('link', { name: 'รายการ', exact: true }).first().click();
  await expect(page.getByTestId('transactions-gate')).toHaveCount(0);
  await expect(page.getByTestId('tx-count')).toBeVisible();
});
