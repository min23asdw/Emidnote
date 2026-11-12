import fs from 'node:fs';
import { expect, test, type Download, type Page } from '@playwright/test';
import ExcelJS from 'exceljs';
import { E2E_PASSWORD, freshApp, pdfFixtures, submitPassword } from './helpers';

/**
 * Spec §13 M7: the tax pack made in the real (production, CSP-locked) app. Its PDF and Excel figures must equal the
 * Report tab's, every page carries the disclaimer, and the draft simulation marks every page.
 */

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-10-04T05:00:00Z'));
  await freshApp(page);
});

async function setUp(page: Page) {
  await page.goto('/import');
  await page.getByTestId('file-input').setInputFiles(pdfFixtures());
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible();
  await page.goto('/tax');
  // one step is open at a time, and the first one is "your year": open the money step
  await page.getByTestId('step-money').locator('summary').first().click();
  for (const m of [
    { date: '2025-01-05', kind: 'THB_TO_USD', usd: '1000', thb: '34000' },
    { date: '2025-06-01', kind: 'USD_TO_THB', usd: '1085', fx: '35' },
  ]) {
    await page.getByTestId('move-add').click();
    const form = page.getByTestId('movement-form');
    await form.getByTestId('move-date').fill(m.date);
    await form.getByTestId('move-kind').selectOption(m.kind);
    await form.getByTestId('move-usd').fill(m.usd);
    if (m.thb) await form.getByTestId('move-thb').fill(m.thb);
    if (m.fx) await form.getByTestId('move-fx').fill(m.fx);
    await form.getByTestId('move-save').click();
    await expect(form).toBeHidden();
  }
  await expect(page.getByTestId('tax-year')).toHaveValue('2025');
}

/** pdf.js in Node: the text of each page, with Thai break hints and spacing removed (see taxPack.test.ts). */
async function pdfPages(d: Download): Promise<string[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(await d.path())), verbosity: 0 }).promise;
  const out: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const items = (await (await doc.getPage(p)).getTextContent()).items as { str?: string }[];
    out.push(flat(items.map((i) => i.str ?? '').join('')));
  }
  return out;
}
const flat = (s: string) => s.replaceAll('​', '').replaceAll('ำา', 'ำ').replace(/\s+/g, '');

async function download(page: Page, id: 'taxpack-pdf' | 'taxpack-xlsx'): Promise<Download> {
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId(id).click()]);
  await expect(page.getByTestId('taxpack-status')).toContainText(file.suggestedFilename());
  return file;
}

test('the tax pack PDF and Excel carry exactly the Report tab figures', async ({ page }) => {
  await setUp(page);
  await page.getByTestId('tax-tool-report').click();
  const table = page.getByTestId('report-table');
  await expect(table).toContainText('37,975.00'); // 1,085 × 35
  const amounts = (await table.locator('tbody tr td:last-child').allTextContents()).map((s) => s.trim());
  expect(amounts).toHaveLength(17);

  await page.getByTestId('taxpack-name').fill('นาย ทดสอบ ระบบ');
  const pdf = await download(page, 'taxpack-pdf');
  expect(pdf.suggestedFilename()).toBe('EmidNote_TaxPack_2568.pdf');
  const pages = await pdfPages(pdf);
  const all = pages.join('');
  for (const a of amounts) expect(all).toContain(flat(a));
  expect(pages[0]).toContain(flat('นาย ทดสอบ ระบบ'));
  const disclaimer = flat(await page.getByTestId('tax-disclaimer').innerText());
  for (const [i, text] of pages.entries()) expect(text, `page ${i + 1}`).toContain(disclaimer);

  const xlsx = await download(page, 'taxpack-xlsx');
  expect(xlsx.suggestedFilename()).toBe('EmidNote_TaxPack_2568.xlsx');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(new Uint8Array(fs.readFileSync(await xlsx.path())).buffer);
  const tax = wb.getWorksheet('Tax_2568')!;
  amounts.forEach((a, i) => expect(tax.getRow(i + 2).getCell(2).value, a).toBe(Number(a.replace(/[฿,]/g, ''))));
  for (const n of ['CashFlows', 'Remittance_Allocation', 'Dividends', 'FX', 'Transactions', 'Documents'])
    expect(wb.getWorksheet(n), n).toBeTruthy();
});

test('while the draft rule is simulated, every page of the PDF says it cannot be filed', async ({ page }) => {
  await setUp(page);
  await page.getByTestId('tax-tool-settings').click();
  await page.getByTestId('draft-toggle').check();
  await page.keyboard.press('Escape');
  await page.getByTestId('tax-tool-report').click();
  await expect(page.getByTestId('taxpack-card')).toContainText('ป้ายเตือน');
  const banner = flat(await page.getByTestId('draft-banner').locator('span, p').first().innerText());
  const pages = await pdfPages(await download(page, 'taxpack-pdf'));
  for (const [i, text] of pages.entries()) expect(text, `page ${i + 1}`).toContain(banner);
});
