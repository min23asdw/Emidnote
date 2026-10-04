import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import ExcelJS from 'exceljs';
import { E2E_PASSWORD, fixture, freshApp, pdfFixtures, submitPassword } from './helpers';

const TOOLS = ['sales', 'planner', 'report', 'details', 'settings'] as const;

test.beforeEach(async ({ page }) => {
  // Fixed "today" so the default year and date limits don't depend on when CI runs.
  await page.clock.setFixedTime(new Date('2026-10-04T05:00:00Z'));
  await freshApp(page);
});

/** The Tax page needs imported documents, so most tests start from the synthetic notes. */
async function importNotes(page: Page) {
  await page.goto('/import');
  await page.getByTestId('file-input').setInputFiles(pdfFixtures());
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible();
}

async function addMovement(page: Page, m: { date: string; kind: string; usd: string; thb?: string; fx?: string }) {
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

/** Steps fold once done; open one before working in it. */
async function openStep(page: Page, id: 'step-year' | 'step-money' | 'step-dividends') {
  const step = page.getByTestId(id);
  if ((await step.getAttribute('open')) === null) await step.locator('summary').click();
}

async function addDividend(page: Page, d: { symbol: string; date: string; gross: string; wht: string }) {
  await openStep(page, 'step-dividends');
  await page.getByTestId('div-add').click();
  await page.getByTestId('div-symbol').fill(d.symbol);
  await page.getByTestId('div-date').fill(d.date);
  await page.getByTestId('div-gross').fill(d.gross);
  await page.getByTestId('div-wht').fill(d.wht);
  await page.getByTestId('div-save').click();
  await expect(page.getByTestId('div-form')).toBeHidden();
}

test('Tax is disabled until documents are imported, then opens on the summary and the steps', async ({ page }) => {
  await expect(page.getByTestId('nav-tax-disabled')).toHaveAttribute('aria-disabled', 'true');
  await page.goto('/tax');
  await expect(page.getByTestId('tax-gate')).toBeVisible();
  await expect(page.getByTestId('tax-disclaimer')).toBeVisible();
  await importNotes(page);
  await expect(page.getByTestId('nav-tax-disabled')).toHaveCount(0);
  await page.getByRole('link', { name: 'ภาษี' }).click();
  await expect(page.getByTestId('tax-summary')).toBeVisible();
  // nothing entered yet: steps 1 and 2 are open and waiting
  await expect(page.getByTestId('step-year')).toHaveAttribute('open', '');
  await expect(page.getByTestId('step-money')).toHaveAttribute('open', '');
});

test('the summary explains its numbers line by line (where does net income come from?)', async ({ page }) => {
  await importNotes(page);
  await page.goto('/tax');
  await page.getByTestId('tax-days').fill('300');
  await page.getByTestId('tax-add-income').click();
  await page.getByTestId('tax-income-0').fill('300000');
  await page.getByTestId('tax-year-save').click();
  const waterfall = page.getByTestId('tax-waterfall');
  await expect(waterfall).toContainText('฿300,000.00');
  await expect(waterfall).toContainText('-฿100,000.00'); // 50% expense, capped
  await expect(waterfall).toContainText('-฿60,000.00'); // personal allowance
  await expect(waterfall).toContainText('฿140,000.00');
  await expect(page.getByTestId('tax-headline')).toContainText('ไม่ต้องจ่ายภาษีเพิ่ม');
  // step 1 is done: it stays open while you work, and is folded next time the page opens
  await expect(page.getByTestId('step-year')).toHaveAttribute('open', '');
  await page.reload();
  await expect(page.getByTestId('step-year')).not.toHaveAttribute('open', '');
  await expect(page.getByTestId('step-year')).toContainText('300 วัน');
});

test('disclaimer stays; the draft simulation lives in settings and keeps its banner until off', async ({ page }) => {
  await importNotes(page);
  await page.goto('/tax');
  for (const tool of TOOLS) {
    await page.getByTestId(`tax-tool-${tool}`).click();
    await expect(page.getByTestId(`tax-tool-panel-${tool}`)).toBeVisible();
    await expect(page.getByTestId('tax-disclaimer')).toBeVisible();
  }
  await page.getByTestId('tax-tool-settings').click();
  await page.getByTestId('draft-toggle').check();
  await expect(page.getByTestId('draft-banner')).toBeVisible();
  await page.getByTestId('tax-tool-planner').click();
  await expect(page.getByTestId('draft-banner')).toBeVisible();
  await page.getByTestId('draft-banner').getByRole('button').click();
  await expect(page.getByTestId('draft-banner')).toHaveCount(0);
  // not stored: a reload starts with the simulation off
  await page.getByTestId('tax-tool-settings').click();
  await page.getByTestId('draft-toggle').check();
  await page.reload();
  await expect(page.getByTestId('draft-banner')).toHaveCount(0);
});

test('tools follow the WAI-ARIA tabs pattern: arrows move, one tab stop, panel labelled', async ({ page }) => {
  await importNotes(page);
  await page.goto('/tax');
  const first = page.getByTestId('tax-tool-sales');
  await expect(first).toHaveAttribute('tabindex', '0');
  await expect(page.getByTestId('tax-tool-planner')).toHaveAttribute('tabindex', '-1');
  await first.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('tax-tool-planner')).toBeFocused();
  await expect(page.getByTestId('tax-tool-planner')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', 'tax-tool-planner');
  await page.keyboard.press('End');
  await expect(page.getByTestId('tax-tool-settings')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('tax-tool-sales')).toBeFocused();
});

test('reference example: principal + dividend brought home, tax, credit and the planner', async ({ page }) => {
  await importNotes(page);
  await page.goto('/tax');
  await expect(page.getByTestId('move-empty')).toBeVisible();
  await addMovement(page, { date: '2025-01-05', kind: 'THB_TO_USD', usd: '1000', thb: '34000' });
  await addDividend(page, { symbol: 'ko', date: '2025-03-01', gross: '100', wht: '15' });
  await expect(page.getByTestId('div-table')).toContainText('KO');

  // a remittance without a rate is refused, with the reason under the rate field
  await openStep(page, 'step-money');
  await page.getByTestId('move-add').click();
  await page.getByTestId('move-date').fill('2025-06-01');
  await page.getByTestId('move-kind').selectOption('USD_TO_THB');
  await page.getByTestId('move-usd').fill('1085');
  await page.getByTestId('move-save').click();
  await expect(page.getByTestId('move-fx')).toHaveAttribute('aria-invalid', 'true');
  // "35." is tidied to "35" when the field is left
  await page.getByTestId('move-fx').fill('35.');
  await page.getByTestId('move-fx').blur();
  await expect(page.getByTestId('move-fx')).toHaveValue('35');
  await page.getByTestId('move-save').click();
  await expect(page.getByTestId('movement-form')).toBeHidden();
  await expect(page.getByTestId('alloc-warnings')).toHaveCount(0);

  // 2025: 300 days in Thailand, salary 600,000
  await expect(page.getByTestId('tax-year')).toHaveValue('2025');
  await openStep(page, 'step-year');
  await page.getByTestId('tax-days').fill('400');
  await expect(page.getByTestId('tax-days')).toHaveAttribute('aria-invalid', 'true');
  await page.getByTestId('tax-days').fill('300');
  await page.getByTestId('tax-add-income').click();
  await page.getByTestId('tax-income-0').fill('600000');
  await page.getByTestId('tax-year-save').click();
  // net 440,000 + 3,500 gross dividend: tax 21,850 vs 21,500 without it
  await expect(page.getByTestId('tax-waterfall')).toContainText('฿21,850.00');
  await expect(page.getByTestId('tax-foreign-line')).toContainText('฿350.00');

  // credit = min(525, 3,500 / 603,500 × 21,850)
  await openStep(page, 'step-dividends');
  await expect(page.getByTestId('ftc-credit')).toHaveText('฿126.72');

  await page.getByTestId('tax-tool-report').click();
  await expect(page.getByTestId('report-table')).toContainText('37,975.00'); // 1,085 × 35
  await page.getByTestId('tax-tool-details').click();
  await expect(page.getByTestId('policy-compare')).toBeVisible();
  // charts draw once near the viewport
  await page.getByTestId('widget-tax-marginal').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('tax-marginal-chart')).toBeVisible();

  // the planner answers, and a lone "." doesn't break it
  await page.getByTestId('tax-tool-planner').click();
  await page.getByTestId('plan-target').fill('.');
  await expect(page.getByTestId('tax-tool-panel-planner')).toBeVisible();
  await page.getByTestId('plan-target').fill('1000');
  await expect(page.getByTestId('plan-result')).toBeVisible();
  await expect(page.getByTestId('plan-DRAFT_2Y')).toContainText('จำลอง');
});

test('invested / sold / cost: every sale with both rates and invoices, as Excel; principal estimated', async ({
  page,
}) => {
  // the mbox carries the fixtures' sale
  await page.goto('/import');
  await page.getByTestId('file-input').setInputFiles([...pdfFixtures(), fixture('Dime.mbox')]);
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible();
  await page.goto('/tax?tool=sales');
  await expect(page.getByTestId('sales-years')).toBeVisible();
  // no transfers recorded: principal comes from the purchases
  await expect(page.getByTestId('tax-principal')).toContainText('ประมาณจากการซื้อ');
  await expect(page.getByTestId('principal-estimate')).toBeVisible();
  // pick the year that has the sale
  const sale = page.locator('[data-testid^=sale-]').first();
  for (const y of await page.getByTestId('tax-year').locator('option').allTextContents()) {
    await page.getByTestId('tax-year').selectOption({ label: y });
    if (await sale.isVisible()) break;
  }
  await expect(sale).toBeVisible();
  await sale.locator('summary').click();
  await expect(sale).toContainText('DIME');
  const [xlsx] = await Promise.all([page.waitForEvent('download'), page.getByTestId('sales-xlsx').click()]);
  expect(xlsx.suggestedFilename()).toMatch(/^EmidNote_Sales_.*\.xlsx$/);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(new Uint8Array(fs.readFileSync(await xlsx.path())).buffer);
  expect(wb.worksheets.map((w) => w.name)).toEqual(['สรุปรายปี', 'การขาย', 'ต้นทุนที่ใช้']);
  expect(wb.getWorksheet('การขาย')!.rowCount).toBeGreaterThan(1);
});

test('W-8BEN: Dime renews it, so the only warning is a dividend withheld at about 30%', async ({ page }) => {
  await importNotes(page);
  await page.goto('/tax?tool=settings');
  await expect(page.getByTestId('w8ben-card')).toContainText('อัตโนมัติ');
  await addDividend(page, { symbol: 'KO', date: '2025-03-01', gross: '100', wht: '30' });
  await expect(page.getByTestId('div-30')).toBeVisible();
  await page.goto('/');
  await expect(page.getByTestId('wht-banner')).toBeVisible();
  await page.getByTestId('wht-banner').click();
  await expect(page).toHaveURL(/\/tax#step-dividends/);
});

test('fits a 360px phone without horizontal scroll @mobile', async ({ page }) => {
  await importNotes(page);
  await page.setViewportSize({ width: 360, height: 780 });
  // with rows in the lists, which is what widens a layout
  await page.goto('/tax');
  await addMovement(page, { date: '2025-01-05', kind: 'THB_TO_USD', usd: '123456.78', thb: '4200000' });
  await addMovement(page, { date: '2025-06-01', kind: 'USD_TO_THB', usd: '99999.99', fx: '35.1234' });
  // the phone layout keeps every action on screen
  await expect(page.getByTestId('move-cards').getByRole('button', { name: 'แก้ไข' }).first()).toBeVisible();
  for (const tool of TOOLS) {
    await page.goto(`/tax?tool=${tool}`);
    await expect(page.getByTestId(`tax-tool-panel-${tool}`)).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, tool).toBeLessThanOrEqual(0);
  }
});
