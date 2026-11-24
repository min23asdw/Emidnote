import { expect, test, type Page } from '@playwright/test';
import { dupCopy, dupOriginal, single, brokenTotal } from '../fixtures/cases';
import { fixture, freshApp, reviewFixture, submitPassword, E2E_PASSWORD, OTHER_PASSWORD } from './helpers';

const fileOf = (inv: string) => `Dime_offshore_confirmationNote_${inv}.pdf`;

async function importFiles(page: Page, files: string[], password = E2E_PASSWORD): Promise<void> {
  await page.goto('/import');
  await page.getByTestId('file-input').setInputFiles(files);
  await submitPassword(page, password);
  await expect(page.getByTestId('import-summary')).toBeVisible();
}

async function openIssue(page: Page, kind: string): Promise<void> {
  await page
    .getByRole('link', { name: /ตรวจทาน/ })
    .first()
    .click();
  await page.locator(`[data-testid=issue-row][data-kind=${kind}]`).first().click();
  await expect(page.getByTestId('issue-detail')).toHaveAttribute('data-kind', kind);
}

const counted = async (page: Page) => {
  await page.getByRole('link', { name: 'ภาพรวม' }).first().click();
  return page.getByTestId('kpi-counted');
};

test.beforeEach(async ({ page }) => freshApp(page));

test('A: duplicate invoices name both files; "use A" keeps the total; undo; keep both asks first', async ({ page }) => {
  await importFiles(page, [
    reviewFixture(fileOf(dupOriginal.taxInvoiceNo)),
    reviewFixture(fileOf(dupCopy.taxInvoiceNo)),
  ]);
  await expect(page.getByTestId('decide-banner')).toContainText('มี 1 เรื่องรอให้คุณเลือก');
  await expect(page.getByTestId('nav-review-badge')).toHaveText('1');

  await openIssue(page, 'A');
  const detail = page.getByTestId('issue-detail');
  await expect(detail.getByTestId('what')).toContainText(fileOf(dupOriginal.taxInvoiceNo));
  await expect(detail.getByTestId('what')).toContainText(fileOf(dupCopy.taxInvoiceNo));
  await expect(detail.getByTestId('file-name')).toHaveText([
    fileOf(dupOriginal.taxInvoiceNo),
    fileOf(dupCopy.taxInvoiceNo),
  ]);
  await expect(detail.getByTestId('effect')).toContainText('2 รายการ');
  await expect(detail.getByTestId('compare-rows')).toContainText('ตรงกัน');
  // "keep both" is never the first action
  await expect(detail.getByTestId('actions').getByRole('button').first()).toHaveAttribute(
    'data-testid',
    'action-use-a',
  );

  await detail.getByTestId('action-use-a').click();
  await expect(page.getByTestId('group-decide')).toHaveCount(0);
  await expect(page.getByTestId('nav-review-badge')).toHaveCount(0);
  await expect(await counted(page)).toHaveText('2');

  // Undo from the history brings the decision back.
  await page
    .getByRole('link', { name: /ตรวจทาน/ })
    .first()
    .click();
  await page.getByTestId('history').locator('summary').click();
  await page.getByTestId('history-undo').first().click();
  await expect(page.getByTestId('group-decide')).toBeVisible();

  await openIssue(page, 'A');
  await page.getByTestId('action-keep-both').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('ยอดที่นับจะเพิ่ม 2 รายการ');
  await dialog.getByTestId('confirm-keep-both').click();
  await expect(await counted(page)).toHaveText('4');
});

test('B: a matched cancellation e-mail is shown with its wording, nothing to decide', async ({ page }) => {
  await importFiles(page, [fixture('Dime.mbox')]);
  await expect(page.getByTestId('decide-banner')).toHaveCount(0);
  await openIssue(page, 'B');
  const detail = page.getByTestId('issue-detail');
  await expect(detail.getByTestId('evidence')).toContainText('Please ignore');
  await expect(detail.getByTestId('evidence')).toContainText('ใบยกเลิกใบกำกับภาษี');
  await expect(detail.getByTestId('what')).toContainText(fileOf(dupCopy.taxInvoiceNo));
  await expect(detail.getByTestId('file-card').first()).toContainText('ที่มา: อีเมล');
});

test('C: a notice without its file waits, then resolves when the file arrives', async ({ page }) => {
  await page.goto('/import');
  await page.getByTestId('file-input').setInputFiles(fixture('notice-only.mbox'));
  await expect(page.getByTestId('import-summary')).toBeVisible();
  await openIssue(page, 'C');
  await expect(page.getByTestId('issue-detail').getByTestId('what')).toContainText(dupCopy.taxInvoiceNo);

  await importFiles(page, [
    reviewFixture(fileOf(dupOriginal.taxInvoiceNo)),
    reviewFixture(fileOf(dupCopy.taxInvoiceNo)),
  ]);
  await page
    .getByRole('link', { name: /ตรวจทาน/ })
    .first()
    .click();
  await expect(page.locator('[data-testid=issue-row][data-kind=C]')).toHaveCount(0);
  await expect(page.locator('[data-testid=issue-row][data-kind=B]')).toHaveCount(1);
  await expect(page.getByTestId('group-decide')).toHaveCount(0);
});

test('E: two copies of one invoice with different numbers; choosing one resolves it', async ({ page }) => {
  await importFiles(page, [
    reviewFixture(fileOf(single.taxInvoiceNo)),
    reviewFixture(`Dime_offshore_confirmationNote_${single.taxInvoiceNo}_revised.pdf`),
  ]);
  await openIssue(page, 'E');
  const detail = page.getByTestId('issue-detail');
  await expect(detail.getByTestId('row-diff')).toContainText('200.11');
  await detail.getByRole('button', { name: /_revised\.pdf/ }).click();
  await expect(page.getByTestId('group-decide')).toHaveCount(0);
  // The other copy is now shown as replaced by the chosen one (information only).
  await page.locator('[data-testid=issue-row][data-kind=E]').first().click();
  await expect(page.getByTestId('issue-detail').getByTestId('what')).toContainText('_revised.pdf');
});

test('F: a misprinted row: open the PDF at the row, fix the value with a live check, then acknowledge the summary', async ({
  page,
}) => {
  await importFiles(page, [reviewFixture(fileOf(brokenTotal.taxInvoiceNo))]);
  await openIssue(page, 'F');
  const detail = page.getByTestId('issue-detail');
  await expect(detail.getByTestId('evidence')).toContainText('ต่าง 0.1');

  await detail.getByTestId('evidence').getByRole('button', { name: 'เปิด PDF' }).click();
  await submitPassword(page, E2E_PASSWORD); // the preview asks again: passwords are never stored
  await expect(page.getByTestId('pdf-highlight')).toBeVisible();

  await detail.getByTestId('action-edit').click();
  const form = page.getByTestId('row-form');
  const thb = form.locator('input[name=totalT]');
  const fixed = (Number((await thb.inputValue()).replace(/,/g, '')) - 0.1).toFixed(2);
  await thb.fill(fixed);
  await expect(page.getByTestId('row-form-check')).toContainText('ตัวเลขลงตัว');
  await form.getByRole('button', { name: 'บันทึก' }).click();

  // V2 is gone; the summary page that agreed with the misprint is now flagged (G) and can be acknowledged.
  await expect(page.locator('[data-testid=issue-row][data-kind=F]')).toHaveCount(0);
  await openIssue(page, 'G');
  await page.getByTestId('action-ack').click();
  await expect(page.getByTestId('group-decide')).toHaveCount(0);
});

test('K: a file with another password is kept and can be retried from Review', async ({ page }) => {
  await page.goto('/import');
  await page
    .getByTestId('file-input')
    .setInputFiles([
      reviewFixture(fileOf(single.taxInvoiceNo)),
      reviewFixture('Dime_offshore_confirmationNote_OTHER_ACCOUNT.pdf'),
    ]);
  await submitPassword(page, E2E_PASSWORD);
  // End of batch: the other file needs a different password; skip it for now.
  await expect(page.getByRole('dialog')).toContainText('OTHER_ACCOUNT');
  await page.getByRole('dialog').getByRole('button', { name: 'ข้ามไฟล์เหล่านี้' }).click();
  await expect(page.getByTestId('import-summary')).toBeVisible();

  await openIssue(page, 'K');
  await expect(page.getByTestId('issue-detail').getByTestId('what')).toContainText('OTHER_ACCOUNT');
  await page.getByTestId('action-retry').click();
  await submitPassword(page, OTHER_PASSWORD);
  await expect(page.locator('[data-testid=issue-row][data-kind=K]')).toHaveCount(0);
  await expect(await counted(page)).toHaveText('4');
});
