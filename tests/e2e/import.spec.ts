import { expect, test } from '@playwright/test';
import { dupCopy, dupOriginal, single, threeRows } from '../fixtures/cases';
import { dumpStorage, fixture, freshApp, pdfFixtures, reviewFixture, submitPassword, E2E_PASSWORD } from './helpers';

test.beforeEach(async ({ page }) => freshApp(page));

test('wrong password can be retried; the password never reaches storage or the console', async ({ page }) => {
  const consoleText: string[] = [];
  page.on('console', (m) => consoleText.push(m.text()));
  await page.goto('/import');
  await page.getByTestId('file-input').setInputFiles([...pdfFixtures(), fixture('pdf', 'newsletter.pdf')]);

  await submitPassword(page, '11111111');
  await expect(page.getByRole('alert')).toContainText('รหัสผ่านไม่ถูกต้อง');
  await submitPassword(page, '22222222');
  await expect(page.getByRole('alert')).toBeVisible();
  await submitPassword(page, E2E_PASSWORD);

  const summary = page.getByTestId('import-summary');
  await expect(summary).toBeVisible();
  await expect(summary).toContainText('4 รายการ'); // 1 + 3 rows
  await expect(page.getByTestId('queue-counts').locator('[data-state=ok]')).toContainText('2');
  await expect(page.getByTestId('queue-counts').locator('[data-state=unsupported]')).toContainText('1'); // not a Dime document

  const stored = await dumpStorage(page);
  expect(stored).toContain('DIMEOS20250602000101'); // sanity: we are looking at the right data
  // the parsed numbers are stored exactly as printed on the note, not just the file names
  expect(stored).toContain(single.rows[0]!.total[1].replace(/,/g, ''));
  expect(stored).toContain(threeRows.rows[0]!.total[1].replace(/,/g, ''));
  for (const pw of [E2E_PASSWORD, '11111111', '22222222']) {
    expect(stored).not.toContain(pw);
    expect(consoleText.join('\n')).not.toContain(pw);
  }

  await page.getByRole('link', { name: 'ภาพรวม' }).first().click();
  await expect(page.getByTestId('kpi-counted')).toHaveText('4');
});

test('re-importing the same files skips them without asking for the password', async ({ page }) => {
  await page.goto('/import');
  await page.getByTestId('file-input').setInputFiles(pdfFixtures());
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible();

  await page.getByRole('button', { name: 'นำเข้าเพิ่ม' }).click();
  await page.getByTestId('file-input').setInputFiles(pdfFixtures());
  await expect(page.getByTestId('import-summary')).toContainText('ซ้ำ 2');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('an mbox with a cancellation notice voids the duplicate invoice', async ({ page }) => {
  await page.goto('/import');
  await page.getByTestId('file-input').setInputFiles(fixture('Dime.mbox'));
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible();
  await expect(page.getByTestId('mail-stats')).toContainText('3 อีเมล');

  await page.getByRole('link', { name: 'รายการ' }).first().click();
  await expect(page.getByTestId('tx-count')).toContainText('2 รายการ'); // 4 parsed, 2 voided
  await page.getByLabel('แสดงรายการที่ไม่นับ').check();
  await expect(page.getByTestId('tx-count')).toContainText('4 รายการ');
  // the table shows an icon whose accessible name says why the row doesn't count
  await expect(page.getByRole('link', { name: /ยกเลิกแล้ว/ }).first()).toBeVisible();

  await page
    .getByRole('link', { name: /ตรวจทาน/ })
    .first()
    .click();
  await expect(page.locator('[data-testid=issue-row][data-kind=B]')).toHaveCount(1);
  await expect(page.getByTestId('group-decide')).toHaveCount(0);
});

test('works offline after the first visit', async ({ page, context }) => {
  await page.goto('/');
  await page.waitForFunction(async () => (await navigator.serviceWorker.ready).active?.state === 'activated');
  await page.reload(); // let the service worker control the page
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'ยังไม่มีข้อมูล' })).toBeVisible();
  await page.getByRole('link', { name: 'นำเข้า' }).first().click();
  await page.getByTestId('file-input').setInputFiles(pdfFixtures());
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible();
  await context.setOffline(false);
});

test('mobile layout has no horizontal scroll @mobile', async ({ page }) => {
  await page.goto('/import');
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('when an import finishes the result is on screen with one obvious next step', async ({ page }) => {
  await page.goto('/import');
  await page.getByTestId('file-input').setInputFiles(pdfFixtures());
  await submitPassword(page, E2E_PASSWORD);
  const done = page.getByTestId('import-summary');
  await expect(done).toBeInViewport();
  await expect(page.getByRole('heading', { name: 'นำเข้าเสร็จแล้ว' })).toBeFocused();
  // the per-file list is folded away; nothing to decide → the next step is the Dashboard
  await expect(page.getByTestId('import-details')).not.toHaveAttribute('open', '');
  await page.getByTestId('next-dashboard').click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId('kpi-strip')).toBeVisible();
});

test('when something needs deciding, Review is the next step', async ({ page }) => {
  await page.goto('/import');
  await page
    .getByTestId('file-input')
    .setInputFiles([
      reviewFixture(`Dime_offshore_confirmationNote_${dupOriginal.taxInvoiceNo}.pdf`),
      reviewFixture(`Dime_offshore_confirmationNote_${dupCopy.taxInvoiceNo}.pdf`),
    ]);
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('decide-banner')).toBeInViewport();
  await expect(page.getByTestId('next-dashboard')).toHaveCount(0);
  await page.getByTestId('next-review').click();
  await expect(page).toHaveURL(/\/review$/);
});
