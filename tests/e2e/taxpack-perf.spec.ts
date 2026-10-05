import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { freshApp } from './helpers';
import { longTasks, observeLongTasks, seed, seedTaxExtras } from './perf-helpers';

/**
 * Tax pack (M7) performance on the same ledger as the Tax page test. The pack is built in the tax worker, so the
 * page must stay responsive while it is made. Reports time to the download, file size, PDF pages and main-thread
 * long tasks; E2E_TAX_ROWS=20000 reports without asserting.
 */
const ROWS = Number(process.env.E2E_TAX_ROWS ?? 2_000);
const worst = (l: { duration: number }[]) => Math.round(Math.max(0, ...l.map((x) => x.duration)));

async function timeDownload(page: Page, id: 'taxpack-pdf' | 'taxpack-xlsx') {
  await longTasks(page);
  const t0 = Date.now();
  const [file] = await Promise.all([page.waitForEvent('download', { timeout: 240_000 }), page.getByTestId(id).click()]);
  const ms = Date.now() - t0;
  const bytes = fs.readFileSync(await file.path());
  return { ms, kb: Math.round(bytes.length / 1024), bytes, longest: worst(await longTasks(page)) };
}

test(`tax pack with ${ROWS} rows: PDF and Excel`, async ({ page }) => {
  test.setTimeout(600_000);
  await freshApp(page);
  await seed(page, ROWS);
  await seedTaxExtras(page);
  await observeLongTasks(page);
  await page.goto('/tax?tool=report');
  await expect(page.getByTestId('taxpack-card')).toBeVisible({ timeout: 60_000 });
  await page.getByTestId('tax-year').selectOption('2025');
  await expect(page.getByTestId('tax-headline')).toContainText('2568');
  await page.waitForTimeout(500);

  // First PDF loads pdfmake and the fonts; the second shows the steady cost.
  const pdf1 = await timeDownload(page, 'taxpack-pdf');
  const pdf2 = await timeDownload(page, 'taxpack-pdf');
  const xlsx = await timeDownload(page, 'taxpack-xlsx');
  const pages = (pdf1.bytes.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;

  console.log(
    JSON.stringify({
      rows: ROWS,
      pdfFirstMs: pdf1.ms,
      pdfMs: pdf2.ms,
      pdfKB: pdf1.kb,
      pdfPages: pages,
      pdfLongestTask: Math.max(pdf1.longest, pdf2.longest),
      xlsxMs: xlsx.ms,
      xlsxKB: xlsx.kb,
      xlsxLongestTask: xlsx.longest,
    }),
  );

  if (ROWS === 2_000) {
    expect(Math.max(pdf1.longest, pdf2.longest), 'PDF: longest main-thread task').toBeLessThan(50);
    expect(xlsx.longest, 'Excel: longest main-thread task').toBeLessThan(50);
    expect(pdf2.ms, 'PDF at real size').toBeLessThan(10_000);
  }
});
