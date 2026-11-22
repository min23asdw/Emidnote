import { expect, test, type Page } from '@playwright/test';
import { freshApp } from './helpers';

// Synthetic trades only. The row for ZZZ has an unreadable price; the second PTT row repeats the first.
const CSV = [
  'Date,Ticker,Action,Qty,Px,Ccy,Ref',
  '2025-03-10,PTT,Buy,100,34.50,THB,A1',
  '2025-03-11,AOT,Buy,200,60,THB,A2',
  '2025-03-12,AOT,Sell,50,62.25,THB,A3',
  '2025-03-10,PTT,Buy,100,34.50,THB,A1',
  '2025-03-13,ZZZ,Buy,10,abc,THB,A5',
].join('\n');

const file = { name: 'my-trades.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV, 'utf-8') };

test.beforeEach(async ({ page }) => freshApp(page));

async function noHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

async function runFile(page: Page): Promise<void> {
  await page.getByTestId('sheet-file-input').setInputFiles(file);
  await expect(page.getByTestId('sheet-next')).toBeEnabled();
  await page.getByTestId('sheet-next').click();
  // adjust one mapping: the price field reads column 5 ("Px")
  await page.getByTestId('sheet-field-price').selectOption('4');
  await expect(page.getByTestId('sheet-missing')).toHaveCount(0);
  await noHorizontalScroll(page);
  await page.getByTestId('sheet-next').click();
  await page.getByTestId('sheet-next').click();
}

async function flow(page: Page): Promise<void> {
  await page.goto('/import');
  await page.getByTestId('sheet-open').click();
  await runFile(page);
  await expect(page.getByTestId('sheet-count-new')).toContainText('3');
  await expect(page.getByTestId('sheet-count-duplicate')).toContainText('1');
  await expect(page.getByTestId('sheet-count-invalid')).toContainText('1');
  await expect(page.getByTestId('sheet-list-invalid')).toContainText('abc');
  await noHorizontalScroll(page);
  await page.getByTestId('sheet-import-btn').click();
  await expect(page.getByTestId('sheet-done-imported')).toContainText('3');

  await page.goto('/transactions');
  await expect(page.getByTestId('imported-badge').first()).toBeVisible();
  await expect(page.getByText('AOT').first()).toBeVisible();

  // the same file again: nothing new, every valid row is already in the data
  await page.goto('/import');
  await page.getByTestId('sheet-open').click();
  await runFile(page);
  await expect(page.getByTestId('sheet-count-new')).toContainText('0');
  await expect(page.getByTestId('sheet-count-duplicate')).toContainText('4');
  await expect(page.getByTestId('sheet-import-btn')).toBeDisabled();
}

test('spreadsheet import: map, preview, import, then the same file is all duplicates', async ({ page }) => {
  await flow(page);
});

test('spreadsheet import on a phone @mobile', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone viewport only');
  await flow(page);
});
