import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import ExcelJS from 'exceljs';
import { E2E_PASSWORD, fixture, freshApp, pdfFixtures, submitPassword } from './helpers';

const TOOLS = ['sales', 'planner', 'report', 'annual', 'checks', 'details', 'settings'] as const;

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
  await importNotes(page);
  await expect(page.getByTestId('nav-tax-disabled')).toHaveCount(0);
  await page.getByRole('link', { name: 'ภาษี' }).click();
  await expect(page.getByTestId('tax-summary')).toBeVisible();
  // nothing entered yet: steps 1 and 2 are open and waiting
  await expect(page.getByTestId('step-year')).toHaveAttribute('open', '');
  await expect(page.getByTestId('step-money')).toHaveAttribute('open', '');
});

test('step 2 is about money brought home: confirming none finishes it; KKP statements are optional and folded', async ({
  page,
}) => {
  await page.goto('/import');
  await page.getByTestId('what-to-import').locator('summary').click();
  await expect(page.getByTestId('what-to-import')).toContainText('ไม่บังคับ');
  await importNotes(page);
  await page.goto('/tax');
  const step = page.getByTestId('step-money');
  await expect(step).toHaveAttribute('open', '');
  await expect(page.getByTestId('deposit-optional')).not.toHaveAttribute('open', '');
  await page.getByTestId('no-remittance').locator('input').check();
  await expect(step.locator('summary').first()).toContainText('ไม่ได้นำเงินกลับไทย');
  await page.reload();
  // done when the page opened: folded to its summary line
  await expect(page.getByTestId('step-money')).not.toHaveAttribute('open', '');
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

const CRLF = '\r\n';

/** A CSV as Excel saves it on a Thai Windows: BOM, Buddhist years, quoted thousands, CRLF. */
const csvFile = (name: string, lines: string[]) => ({
  name,
  mimeType: 'text/csv',
  buffer: Buffer.from(String.fromCharCode(0xfeff) + lines.join(CRLF) + CRLF, 'utf8'),
});

test('M9: the CSV template imports into cash movements, re-import adds nothing, undo removes the batch', async ({
  page,
}) => {
  await importNotes(page);
  await page.goto('/tax');
  await openStep(page, 'step-money');

  // the template downloads with the header and only comment lines
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('csv-template-movements').click(),
  ]);
  const lines = fs.readFileSync(await download.path(), 'utf8').split(CRLF);
  expect(lines[0]).toBe(String.fromCharCode(0xfeff) + 'date,kind,amount_usd,amount_thb,fx,to_thailand,ref,note');
  expect(lines.slice(1).every((l) => l === '' || l.startsWith('#') || l.startsWith('"#'))).toBe(true);

  const file = csvFile('fcd.csv', [
    'date,kind,amount_usd,amount_thb,fx,to_thailand,ref,note',
    '15/01/2568,THB_TO_USD,"1,000.00","34,500.00",,,FCD-1,',
    '20/03/2568,USD_TO_THB,200,"6,800",34,ใช่,,',
    '2025-04-01,INTEREST,1.25,,,,,',
    '02/04/2025,NOPE,1,,,,,',
  ]);
  await page.getByTestId('csv-file-movements').setInputFiles(file);
  const preview = page.getByTestId('csv-preview');
  await expect(preview.getByTestId('csv-counts')).toContainText('ใหม่ 3');
  await expect(preview.getByTestId('csv-counts')).toContainText('ผิดพลาด 1');
  await expect(preview.getByTestId('csv-row-5')).toHaveAttribute('data-status', 'error');
  await expect(preview.getByTestId('csv-row-5')).toContainText('THB_TO_USD');
  // recorded THB→USD replaces the principal estimate, and the preview says so
  await expect(preview.getByTestId('csv-estimate')).toBeVisible();
  await preview.getByTestId('csv-commit').click();
  await expect(page.getByTestId('csv-done')).toContainText('นำเข้าแล้ว 3 รายการ');
  const table = page.getByTestId('move-table');
  await expect(table.locator('tr[data-testid^="move-row-"]')).toHaveCount(3);
  await expect(table).toContainText('$1,000.00');
  await expect(table).toContainText('฿34,500.00');
  await expect(table).toContainText('นำเข้าไทย');

  await page.getByTestId('csv-undo').click();
  await expect(page.getByTestId('csv-undone')).toBeVisible();
  await expect(page.getByTestId('move-empty')).toBeVisible();

  await page.getByTestId('csv-file-movements').setInputFiles(file);
  await page.getByTestId('csv-commit').click();
  await expect(table.locator('tr[data-testid^="move-row-"]')).toHaveCount(3);
  // the same file again: everything is already there
  await page.getByTestId('csv-file-movements').setInputFiles(file);
  await expect(page.getByTestId('csv-counts')).toContainText('มีอยู่แล้ว 3');
  await expect(page.getByTestId('csv-commit')).toBeDisabled();

  // dividends use their own template, in step 3
  await openStep(page, 'step-dividends');
  await page
    .getByTestId('csv-file-dividends')
    .setInputFiles(csvFile('div.csv', ['pay_date,symbol,gross_usd,wht_usd', '10/03/2025,aapl,2.00,0.30']));
  await page.getByTestId('csv-dividends').getByTestId('csv-commit').click();
  await expect(page.getByTestId('div-table')).toContainText('AAPL');
  await expect(page.getByTestId('div-table')).toContainText('$1.70');

  // the yearly totals from the Dime app are compared with the records
  await page.goto('/tax?tool=annual');
  const card = page.getByTestId('annual-card');
  await card.getByTestId('annual-sentOutUSD').fill('1000');
  await card.getByTestId('annual-broughtInUSD').fill('500');
  await card.getByTestId('annual-save').click();
  await expect(card.getByTestId('annual-status-sentOutUSD')).toHaveText('ตรงกัน');
  await expect(card.getByTestId('annual-status-broughtInUSD')).toHaveText('Dime มากกว่า');
  await expect(card.getByTestId('annual-status-sentOutTHB')).toHaveText('ยังไม่กรอก');
  await expect(card.getByTestId('annual-hint-broughtIn')).toContainText('$300.00');
  await page.reload();
  await expect(page.getByTestId('annual-sentOutUSD')).toHaveValue('1000');
});

test('M9: Dime! Save and FCD statements import like notes and feed the money sent abroad', async ({ page }) => {
  await page.goto('/import');
  await page
    .getByTestId('file-input')
    .setInputFiles([
      ...pdfFixtures(),
      fixture('kkp', 'KKP_STATEMENT_save.pdf'),
      fixture('kkp', 'KKP_STATEMENT_fcd.pdf'),
    ]);
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible();

  await page.goto('/tax');
  await openStep(page, 'step-money');
  const card = page.getByTestId('deposit-card');
  await expect(card).toContainText('Dime! Save');
  await expect(card).toContainText('Dime! FCD');
  // 2 KKAPI top-ups + 2 FCD → Dime transfers; the rest are not foreign investment money
  await expect(card.getByTestId('deposit-summary')).toContainText('ใช้ 4 รายการ');
  await expect(card.getByTestId('deposit-summary')).toContainText('แลกเงินระหว่าง Save กับ FCD 2');
  await expect(page.getByTestId('deposit-review')).toHaveCount(0);
  // the derived rows are listed, read-only, next to what the user records
  const table = page.getByTestId('move-table');
  await expect(table.locator('tr[data-testid^="move-row-dep_"]')).toHaveCount(3);
  await expect(table).toContainText('฿4,999.00');
  await expect(table).toContainText('$60.00');
  await expect(table.getByText('จาก statement').first()).toBeVisible();
  await expect(page.getByTestId('step-money')).toContainText('รายการจริงแทนเงินต้นประมาณการ');
  // the cross-checks tool reads the same statements
  await page.goto('/tax?tool=checks');
  const checks = page.getByTestId('checks');
  await expect(checks.getByTestId('checks-continuity')).toContainText('ไม่มีช่วงที่ขาด');
  // the fixture notes start before the statements: that span is still estimated, and says so
  await expect(checks.getByTestId('checks-uncovered')).toBeVisible();
  await expect(checks.getByTestId('checks-cash')).toContainText('ยังไม่มี Monthly statement');
  await expect(checks.getByTestId('checks-holdings')).toContainText('ยังไม่มี Monthly statement');
  // a statement is not something to decide in Review
  await page.goto('/review');
  await expect(page.getByText('KKP_STATEMENT_save.pdf')).toHaveCount(0);
});

/** Make the stored KKP statement look like an older version stored it: unrecognised, nothing read. */
async function ageStoredStatement(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('emidnote');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction('documents', 'readwrite');
          const store = tx.objectStore('documents');
          const all = store.getAll();
          all.onsuccess = () => {
            for (const d of all.result as Record<string, unknown>[]) {
              if (d.docType !== 'DEPOSIT_STATEMENT') continue;
              const { deposit: _gone, ...rest } = d;
              store.put({ ...rest, docType: 'UNKNOWN', parseStatus: 'unsupported', parserVersion: 1 });
            }
          };
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
        };
      }),
  );
}

test('M9: statements read by an older version are read again from the stored file, without picking it', async ({
  page,
}) => {
  await page.goto('/import');
  await page.getByTestId('file-input').setInputFiles([...pdfFixtures(), fixture('kkp', 'KKP_STATEMENT_save.pdf')]);
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible();
  await ageStoredStatement(page);

  // the banner offers it, with one password
  await page.goto('/tax');
  await expect(page.getByTestId('reread')).toContainText('1');
  await page.getByTestId('reread-button').click();
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('reread-done')).toContainText('1');
  await openStep(page, 'step-money');
  await expect(page.getByTestId('deposit-card')).toContainText('Dime! Save');

  // and the next ordinary import does it on its own
  await ageStoredStatement(page);
  await page.goto('/import');
  await page.getByTestId('file-input').setInputFiles(pdfFixtures());
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible();
  await page.goto('/tax');
  await expect(page.getByTestId('reread')).toHaveCount(0);
  await openStep(page, 'step-money');
  await expect(page.getByTestId('deposit-card')).toContainText('Dime! Save');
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
