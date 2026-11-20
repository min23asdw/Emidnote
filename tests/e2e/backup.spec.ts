import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { fixture, freshApp, pdfFixtures, submitPassword, E2E_PASSWORD } from './helpers';

async function fingerprint(page: Page): Promise<string> {
  await page.getByTestId('fingerprint-compute').click();
  await expect(page.getByTestId('fingerprint')).toHaveText(/^[0-9a-f]{64}$/);
  return (await page.getByTestId('fingerprint').textContent())!;
}

async function wipe(page: Page): Promise<void> {
  await page.getByRole('textbox', { name: /พิมพ์คำว่า/ }).fill('DELETE');
  await page.getByRole('button', { name: 'ลบข้อมูลทั้งหมด' }).click();
  await page.waitForURL('/');
  // A wiped app is a first visit again, so the tour opens; this test is about the data, so it is marked seen.
  await page.evaluate(() => localStorage.setItem('emidnote.tourSeen', 'true'));
  await page.goto('/settings');
}

test.beforeEach(async ({ page }) => freshApp(page));

// Spec §13 M3: backup → wipe → restore gives the same data (hash).
test('encrypted backup → wipe → restore gives byte-identical data', async ({ page }) => {
  await page.goto('/import');
  await page.getByTestId('file-input').setInputFiles([...pdfFixtures(), fixture('Dime.mbox')]);
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible();

  await page.goto('/settings');
  const before = await fingerprint(page);
  await page.getByTestId('backup-passphrase').fill('abc');
  await expect(page.getByTestId('backup-passphrase-short')).toBeVisible();
  await expect(page.getByTestId('backup-create')).toBeDisabled();
  await page.getByTestId('backup-passphrase').fill('my backup phrase');
  await expect(page.getByTestId('backup-passphrase-short')).toHaveCount(0);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('backup-create').click()]);
  expect(download.suggestedFilename()).toMatch(/^emidnote-backup-\d{4}-\d{2}-\d{2}\.emidnote$/);
  const file = await download.path();

  await wipe(page);
  expect(await fingerprint(page)).not.toBe(before);
  // really empty: the wipe left no ledger behind
  await page.goto('/');
  await expect(page.getByTestId('dashboard-empty')).toBeVisible();
  await page.goto('/settings');

  await page
    .getByTestId('restore-input')
    .setInputFiles({ name: 'backup.emidnote', mimeType: 'application/octet-stream', buffer: fs.readFileSync(file) });
  await page.getByTestId('restore-passphrase').fill('wrong');
  await page.getByRole('button', { name: 'เปิดไฟล์' }).click();
  await expect(page.getByRole('alert')).toContainText('รหัสผ่านไม่ถูกต้อง');
  await page.getByTestId('restore-passphrase').fill('my backup phrase');
  await page.getByRole('button', { name: 'เปิดไฟล์' }).click();
  const plan = page.getByTestId('restore-plan');
  await expect(plan).toContainText('ยังไม่มีข้อมูล');
  await expect(plan.getByTestId('restore-row-documents')).toBeVisible();
  await page.getByTestId('restore-confirm').click();
  await expect(page.getByTestId('restore-done')).toBeVisible();

  expect(await fingerprint(page)).toBe(before);
  // the restored ledger is what the user sees, not just an equal hash: 6 counted trades (2 voided by the mbox notice)
  await page.getByRole('link', { name: 'ภาพรวม' }).first().click();
  await expect(page.getByTestId('kpi-counted')).toHaveText('6');
  // the restored PDFs still open
  await page.getByRole('link', { name: 'รายการ', exact: true }).first().click();
  await page.getByTestId('tx-row').first().click();
  await page.getByTestId('tx-detail').getByRole('button', { name: 'เปิด PDF และข้อความดิบ' }).click();
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('pdf-canvas')).toBeVisible();
});

test('restoring into existing data shows the diff', async ({ page }) => {
  await page.goto('/import');
  await page.getByTestId('file-input').setInputFiles(pdfFixtures());
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible();
  await page.goto('/settings');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('backup-create').click()]);
  const before = await fingerprint(page);

  await page.getByTestId('restore-input').setInputFiles(await download.path());
  const plan = page.getByTestId('restore-plan');
  await expect(plan).toContainText('มีข้อมูลอยู่แล้ว');
  await expect(plan.getByTestId('restore-row-documents').locator('td').nth(1)).toHaveText('0'); // nothing new
  await page.getByTestId('restore-confirm').click();
  await expect(page.getByTestId('restore-done')).toBeVisible();
  expect(await fingerprint(page)).toBe(before);

  await page
    .getByTestId('restore-input')
    .setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') });
  await expect(page.getByRole('alert')).toContainText('ไม่ใช่ไฟล์สำรอง');
});
