import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import ExcelJS from 'exceljs';
import Decimal from 'decimal.js';
import { dupCopy, dupOriginal, single, threeRows } from '../fixtures/cases';
import { fixture, freshApp, pdfFixtures, submitPassword, E2E_PASSWORD } from './helpers';

/** All synthetic notes plus the mbox with a cancelled duplicate. */
async function importAll(page: Page): Promise<void> {
  await page.goto('/import');
  await page.getByTestId('file-input').setInputFiles([...pdfFixtures(), fixture('Dime.mbox')]);
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible();
  await page.getByRole('link', { name: 'รายการ', exact: true }).first().click();
}

const thb = (s: string) => new Decimal(s.replace(/,/g, ''));
/** Counted rows of the imported fixtures (the mbox keeps dupOriginal, voids dupCopy): money in, money out, in THB. */
const counted = [...single.rows, ...threeRows.rows, ...dupOriginal.rows];
const bought = counted.filter((r) => r.type === 'BUY').reduce((a, r) => a.plus(thb(r.total[1])), new Decimal(0));
const sold = counted.filter((r) => r.type === 'SEL').reduce((a, r) => a.plus(thb(r.total[1])), new Decimal(0));

/** Rows in the current view (the table is virtualised, so the DOM holds only the rows on screen). */
// Search filters in a deferred render, so wait until the count is for the text in the box.
const settled = (page: Page) => expect(page.locator('[data-testid=tx-count]:not([aria-busy])')).toBeVisible();
const rowCount = async (page: Page) => {
  await settled(page);
  return Number(await page.getByTestId('tx-count').getAttribute('data-rows'));
};
const expectRows = (page: Page, n: number) =>
  expect(page.getByTestId('tx-count')).toHaveAttribute('data-rows', String(n));

test.beforeEach(async ({ page }) => freshApp(page));

test('search, filters, multi-sort, grouping with sums, columns and the excluded toggle', async ({ page }) => {
  await importAll(page);
  const total = await rowCount(page);
  expect(total).toBe(6);
  // the header splits money in and out; net = bought − sold (never the two added together)
  const sums = (await page.getByTestId('tx-sum').innerText())
    .match(/[\d,]+\.\d{2}/g)!
    .map((x) => Number(x.replace(/,/g, '')));
  expect(sums).toHaveLength(3);
  expect(counted).toHaveLength(total);
  expect(sums[0]).toBeCloseTo(bought.toNumber(), 2);
  expect(sums[1]).toBeCloseTo(sold.toNumber(), 2);
  expect(sums[2]).toBeCloseTo(bought.minus(sold).toNumber(), 2);
  // the cancelled duplicate is hidden by default and shown struck through on demand
  await expect(page.locator('[data-testid=tx-row][data-excluded]')).toHaveCount(0);
  await page.getByTestId('show-excluded').check();
  await expectRows(page, total + 2);
  await page.getByTestId('tx-search').fill(dupCopy.taxInvoiceNo);
  await settled(page);
  await expect(page.locator('[data-testid=tx-row][data-excluded=VOIDED]')).toHaveCount(2);
  await page.getByTestId('tx-search').fill('');
  await settled(page);
  await page.getByTestId('show-excluded').uncheck();

  // fuzzy search on ticker / order id / invoice
  await page.getByTestId('tx-search').fill('sblk');
  await settled(page);
  await expect(page.getByTestId('tx-row')).toHaveCount(1);
  await page.getByTestId('tx-search').fill(threeRows.taxInvoiceNo.slice(-4));
  await expectRows(page, threeRows.rows.length);
  await page.getByTestId('tx-search').fill('');
  await settled(page);

  // per-column enum filter
  await page.getByTestId('toggle-filters').click();
  await page.getByTestId('filter-type').getByRole('button', { name: 'SEL', exact: true }).click();
  const sells = await rowCount(page);
  expect(sells).toBe(counted.filter((r) => r.type === 'SEL').length);
  for (const badge of await page.getByTestId('tx-row').locator('td:nth-child(3)').allInnerTexts()) {
    expect(badge).toContain('SEL');
  }
  // date range keeps only rows inside it
  await page
    .getByTestId('filter-tradeDate')
    .getByLabel(/ตั้งแต่/)
    .fill('2026-01-01');
  // the only sale is dated 2025, so a range starting in 2026 leaves nothing
  await expect(page.getByTestId('tx-no-match')).toBeVisible();
  await expectRows(page, 0);
  await page
    .getByTestId('filter-tradeDate')
    .getByLabel(/ตั้งแต่/)
    .fill('2025-01-01');
  await expectRows(page, sells);
  await page.getByRole('button', { name: 'ล้างตัวกรอง' }).click();
  await expectRows(page, total);

  // shift-click adds a second sort level
  await page.getByTestId('th-symbol').click();
  await page.getByTestId('th-tradeDate').click({ modifiers: ['Shift'] });
  await expect(page.getByTestId('th-tradeDate')).toContainText('2');
  const symbols = await page.getByTestId('tx-row').locator('td:nth-child(2)').allInnerTexts();
  expect(symbols.slice(0, 10)).toEqual([...symbols.slice(0, 10)].sort((a, b) => a.localeCompare(b)));

  // group by ticker: one row per ticker with Σ THB, expandable
  await page.getByTestId('group-by').selectOption('symbol');
  const groups = page.getByTestId('group-row');
  expect(await groups.count()).toBeGreaterThan(3);
  await expect(page.getByTestId('tx-row')).toHaveCount(0);
  await groups.filter({ hasText: 'TSM' }).first().click();
  await expect(page.getByTestId('tx-row').first()).toBeVisible();
  await page.getByTestId('group-by').selectOption('none');

  // hide a column; the choice is remembered after a reload
  await page.getByTestId('toggle-columns').click();
  await page.getByTestId('col-visible-orderId').uncheck();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('th-orderId')).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('tx-table')).toBeVisible();
  await expect(page.getByTestId('th-orderId')).toHaveCount(0);
});

test('row detail: PDF with the row highlighted and its raw text, edit with audit, delete and undo', async ({
  page,
}) => {
  await importAll(page);
  await page.getByTestId('tx-search').fill('sblk');
  await settled(page);
  await page.getByTestId('tx-row').first().click();
  const detail = page.getByTestId('tx-detail');
  await expect(detail).toContainText('SBLK');
  await expect(detail.getByTestId('file-name')).toContainText(threeRows.taxInvoiceNo);

  await detail.getByRole('button', { name: /เปิด PDF และข้อความดิบ/ }).click();
  await submitPassword(page, E2E_PASSWORD);
  await expect(detail.getByTestId('pdf-highlight')).toBeVisible();
  await expect(detail.getByTestId('pdf-row-text')).toContainText('SBLK');

  // edit: the form re-checks the numbers as you type; the row is marked as edited
  await detail.getByTestId('tx-edit').click();
  await detail.locator('input[name=symbol]').fill('SBLK.X');
  await detail.getByRole('button', { name: 'บันทึก', exact: true }).click();
  await expect(detail).toContainText('SBLK.X');
  await page.keyboard.press('Escape');
  await page.getByTestId('tx-search').fill('');
  await settled(page);
  const before = await rowCount(page);

  await page.getByTestId('tx-search').fill('sblk.x');

  await settled(page);
  await page.getByTestId('tx-row').first().click();
  await page.getByTestId('tx-delete').click();
  await page.getByTestId('tx-delete-confirm').click();
  await expect(page.getByTestId('tx-detail')).toHaveCount(0);
  await page.getByTestId('tx-search').fill('');
  await settled(page);
  await expectRows(page, before - 1);

  // both decisions are in Review's history and can be undone
  await page
    .getByRole('link', { name: /ตรวจทาน/ })
    .first()
    .click();
  await page.getByTestId('history').locator('summary').click();
  await expect(page.getByTestId('history-entry').first()).toContainText('ลบรายการ');
  await page.getByTestId('history-undo').first().click();
  await page.getByRole('link', { name: 'รายการ', exact: true }).first().click();
  await expectRows(page, before);
});

test('exports: styled Excel workbook and a CSV of the current view', async ({ page }) => {
  await importAll(page);
  const total = await rowCount(page);

  const [xlsx] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-xlsx').click()]);
  expect(xlsx.suggestedFilename()).toMatch(/^emidnote-\d{4}-\d{2}-\d{2}\.xlsx$/);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(new Uint8Array(fs.readFileSync(await xlsx.path())).buffer);
  expect(wb.worksheets.map((w) => w.name)).toEqual([
    'Transactions',
    'Documents',
    'Positions',
    'Lots',
    'Realized',
    'Checks',
    'Raw',
    'README',
  ]);
  // the mbox's buys only: positions, no sales
  expect(wb.getWorksheet('Positions')!.rowCount).toBeGreaterThan(1);
  expect(wb.getWorksheet('Positions')!.getCell('B1').value).toBe('หลักทรัพย์');
  const ws = wb.getWorksheet('Transactions')!;
  expect(ws.rowCount).toBe(total + 2 + 1); // counted + 2 voided + header
  expect(ws.getCell('A1').value).toBe('วันที่');
  expect(ws.getRow(1).font?.bold).toBe(true);
  expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
  expect(ws.getCell('A2').value).toBeInstanceOf(Date);
  const voided = ws.getSheetValues().findIndex((v, i) => i > 1 && Array.isArray(v) && v.includes(dupCopy.taxInvoiceNo));
  expect(ws.getRow(voided).font?.strike).toBe(true);

  // the TSM row's printed total (THB) is in the workbook as a number, not text
  const tsm = threeRows.rows[0]!;
  const tsmRow = ws.getSheetValues().find((v) => Array.isArray(v) && v.includes('TSM')) as unknown[];
  expect(tsmRow, 'TSM row in the workbook').toBeTruthy();
  expect(tsmRow).toContain(thb(tsm.total[1]).toNumber());

  await page.getByTestId('tx-search').fill('tsm');

  await settled(page);
  const shown = await rowCount(page);
  const [csv] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-csv').click()]);
  const text = fs.readFileSync(await csv.path(), 'utf8');
  expect(text.charCodeAt(0)).toBe(0xfeff);
  const lines = text.slice(1).trimEnd().split('\r\n');
  expect(lines[0]).toContain('หลักทรัพย์');
  expect(lines).toHaveLength(shown + 1);
  expect(lines.slice(1).every((l) => l.includes('TSM'))).toBe(true);
  expect(lines[1]).toContain(
    thb(tsm.total[1])
      .toFixed(2)
      .replace(/\.?0+$/, ''),
  );
});

test('cards, filter sheet and detail sheet on a phone @mobile', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone layout only');
  await importAll(page);
  // on a phone the table is replaced by cards
  await expect(page.getByTestId('tx-card').first()).toBeVisible();
  await expect(page.getByTestId('tx-table')).toHaveCount(0);
  await page.getByTestId('toggle-filters').click();
  const sheet = page.getByTestId('filter-sheet');
  await sheet.getByTestId('filter-type').getByRole('button', { name: 'BUY', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.getByTestId('tx-card').first().click();
  await expect(page.getByTestId('tx-detail')).toContainText('BUY');
  await page.screenshot({ path: 'test-results/transactions-mobile.png' });
});

test('columns fit their content; drag an edge to resize, double-click to fit again', async ({ page }) => {
  await importAll(page);
  const th = page.getByTestId('th-symbol').locator('..');
  const auto = (await th.boundingBox())!.width;
  const handle = (await page.getByTestId('resize-symbol').boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + 120, handle.y + handle.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await th.boundingBox())!.width).toBeGreaterThan(auto + 80);
  await page.reload();
  await expect.poll(async () => (await th.boundingBox())!.width).toBeGreaterThan(auto + 80);
  await page.getByTestId('resize-symbol').dblclick();
  await expect.poll(async () => Math.round((await th.boundingBox())!.width)).toBe(Math.round(auto));
});
