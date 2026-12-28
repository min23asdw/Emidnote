import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import ExcelJS from 'exceljs';
import { E2E_PASSWORD, fixture, freshApp, pdfFixtures, submitPassword } from './helpers';

const TOOLS = ['planner', 'report', 'checks', 'details', 'settings'] as const;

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
  await openStep(page, 'step-money');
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

/** One step is open at a time; open the one to work in. */
async function openStep(page: Page, id: 'step-year' | 'step-money' | 'step-dividends') {
  const step = page.getByTestId(id);
  if ((await step.getAttribute('open')) === null) await step.locator('summary').first().click();
}

/** Forms save by themselves; wait for the status line to say so. */
async function saved(page: Page, testId: string) {
  await expect(page.getByTestId(testId)).toHaveAttribute('data-status', 'saved');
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

test('Tax shows the demo until documents are imported, then opens on the summary and the steps', async ({ page }) => {
  await expect(page.getByTestId('nav-tax-demo')).toBeVisible();
  await importNotes(page);
  await expect(page.getByTestId('nav-tax-demo')).toHaveCount(0);
  await page.getByRole('link', { name: 'ภาษี' }).click();
  await expect(page.getByTestId('demo-banner')).toHaveCount(0);
  await expect(page.getByTestId('tax-summary')).toBeVisible();
  // nothing entered yet: the first step is open, one at a time
  await expect(page.getByTestId('step-year')).toHaveAttribute('open', '');
  await expect(page.getByTestId('step-money')).not.toHaveAttribute('open', '');
  await expect(page.getByTestId('tax-steps-progress')).toBeVisible();
  // the step's button leads on to the next one
  await page.getByTestId('step-year-next').click();
  await expect(page.getByTestId('step-money')).toHaveAttribute('open', '');
  await expect(page.getByTestId('step-year')).not.toHaveAttribute('open', '');
});

test('step 2 is about money brought home: confirming none finishes it; statements can be imported right there', async ({
  page,
}) => {
  await page.goto('/import');
  await page.getByTestId('what-to-import').locator('summary').click();
  await expect(page.getByTestId('what-to-import')).toContainText('ไม่บังคับ');
  await importNotes(page);
  await page.goto('/tax');
  const step = page.getByTestId('step-money');
  await openStep(page, 'step-money');
  await expect(page.getByTestId('deposit-import')).toBeVisible();
  await expect(page.getByText('ดาวน์โหลดแม่แบบ CSV')).toHaveCount(0);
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
  // no save button: it is stored a moment after typing, and the line says so
  await saved(page, 'tax-year-status');
  await page.getByTestId('tax-how').locator('summary').click();
  const waterfall = page.getByTestId('tax-waterfall');
  await expect(waterfall).toContainText('฿300,000.00');
  await expect(waterfall).toContainText('-฿100,000.00'); // 50% expense, capped
  await expect(waterfall).toContainText('-฿60,000.00'); // personal allowance
  await expect(waterfall).toContainText('฿140,000.00');
  await expect(page.getByTestId('tax-headline')).toContainText('ไม่ต้องจ่ายภาษีเพิ่ม');
  // step 1 is done: it stays open while you work (not folded under the cursor), and is folded next time
  await expect(page.getByTestId('step-year')).toHaveAttribute('open', '');
  await page.reload();
  await expect(page.getByTestId('step-year')).not.toHaveAttribute('open', '');
  await expect(page.getByTestId('step-year')).toContainText('300 วัน');
});

test('disclaimer stays; the draft simulation lives in settings and keeps its banner until off', async ({ page }) => {
  await importNotes(page);
  await page.goto('/tax');
  await expect(page.getByTestId('tax-disclaimer')).toBeVisible();
  // each tool opens in a sheet over the page; closing it clears ?tool=
  for (const tool of TOOLS) {
    await page.getByTestId(`tax-tool-${tool}`).click();
    await expect(page.getByTestId(`tax-tool-panel-${tool}`)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`tool=${tool}`));
    await page.keyboard.press('Escape');
    await expect(page.getByTestId(`tax-tool-panel-${tool}`)).toHaveCount(0);
    await expect(page).not.toHaveURL(/tool=/);
  }
  await page.getByTestId('tax-tool-settings').click();
  await page.getByTestId('draft-toggle').check();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('draft-banner')).toBeVisible();
  await page.getByTestId('tax-tool-planner').click();
  await expect(page.getByTestId('tax-tool-panel-planner')).toBeVisible();
  await expect(page.getByTestId('draft-banner')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByTestId('draft-banner').getByRole('button').click();
  await expect(page.getByTestId('draft-banner')).toHaveCount(0);
  // not stored: a reload starts with the simulation off
  await page.getByTestId('tax-tool-settings').click();
  await page.getByTestId('draft-toggle').check();
  await page.reload();
  await expect(page.getByTestId('draft-banner')).toHaveCount(0);
});

test('tools are cards that open a dialog; a link with ?tool= opens it directly', async ({ page }) => {
  await importNotes(page);
  await page.goto('/tax');
  // no tool is open until one is picked
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByTestId('tax-tool-report').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('ตัวเลขสำหรับ ภ.ง.ด.90');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.goto('/tax?tool=details');
  await expect(page.getByTestId('tax-tool-panel-details')).toBeVisible();
});

test('reference example: principal + dividend brought home, tax, credit and the planner', async ({ page }) => {
  await importNotes(page);
  await page.goto('/tax');
  await openStep(page, 'step-money');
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
  await saved(page, 'tax-year-status');
  // net 440,000 + 3,500 gross dividend: tax 21,850 vs 21,500 without it
  await expect(page.getByTestId('tax-waterfall')).toContainText('฿21,850.00');
  await expect(page.getByTestId('tax-foreign-line')).toContainText('฿350.00');

  // credit = min(525, 3,500 / 603,500 × 21,850)
  await openStep(page, 'step-dividends');
  await expect(page.getByTestId('ftc-credit')).toHaveText('฿126.72');

  await page.getByTestId('tax-tool-report').click();
  await expect(page.getByTestId('report-table')).toContainText('37,975.00'); // 1,085 × 35
  await page.keyboard.press('Escape');
  await page.getByTestId('tax-tool-details').click();
  await expect(page.getByTestId('policy-compare')).toBeVisible();
  // charts draw once near the viewport
  await page.getByTestId('widget-tax-marginal').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('tax-marginal-chart')).toBeVisible();
  await page.keyboard.press('Escape');

  // the planner answers, and a lone "." doesn't break it
  await page.getByTestId('tax-tool-planner').click();
  await page.getByTestId('plan-target').fill('.');
  await expect(page.getByTestId('tax-tool-panel-planner')).toBeVisible();
  await page.getByTestId('plan-target').fill('1000');
  await expect(page.getByTestId('plan-result')).toBeVisible();
  await expect(page.getByTestId('plan-DRAFT_2Y')).toContainText('จำลอง');
});

test('invested / sold / cost on the Transactions page: every sale with both rates and invoices, as Excel', async ({
  page,
}) => {
  // the mbox carries the fixtures' sale
  await page.goto('/import');
  await page.getByTestId('file-input').setInputFiles([...pdfFixtures(), fixture('Dime.mbox')]);
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible();
  // no transfers recorded: principal comes from the purchases
  await page.goto('/tax');
  // the summary shows what can come home tax-free; step 2 says principal was estimated from the purchases
  await expect(page.getByTestId('tax-abroad')).toContainText('นำกลับได้โดยไม่เสียภาษี');
  await expect(page.getByTestId('principal-estimate')).toContainText('ประมาณจากใบยืนยัน');
  // the tool moved to the Transactions page (user feedback); old links follow it
  await expect(page.getByTestId('tax-tool-sales')).toHaveCount(0);
  await page.goto('/tax?tool=sales');
  await expect(page).toHaveURL(/\/transactions\?view=sales$/);
  await expect(page.getByTestId('tx-view-sales')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId('sales-years')).toBeVisible();
  // opens on the latest year with a sale
  const sale = page.locator('[data-testid^=sale-]').first();
  await expect(sale).toBeVisible();
  await sale.locator('summary').click();
  await expect(sale).toContainText('DIME');
  const [xlsx] = await Promise.all([page.waitForEvent('download'), page.getByTestId('sales-xlsx').click()]);
  expect(xlsx.suggestedFilename()).toMatch(/^EmidNote_Sales_.*\.xlsx$/);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(new Uint8Array(fs.readFileSync(await xlsx.path())).buffer);
  expect(wb.worksheets.map((w) => w.name)).toEqual(['สรุปรายปี', 'การขาย', 'ต้นทุนที่ใช้']);
  expect(wb.getWorksheet('การขาย')!.rowCount).toBeGreaterThan(1);
  // a sale's own detail says what it cost and which purchases that came from
  await page.getByTestId('tx-view-list').click();
  const ofType = (type: string) =>
    page.getByTestId('tx-row').filter({ has: page.getByRole('cell', { name: type, exact: true }) });
  await ofType('SEL').first().click();
  const cost = page.getByTestId('sale-cost');
  await expect(cost).toContainText('ต้นทุนของการขายนี้');
  // the fixtures' KO sale has no purchase in the documents: it says so instead of an empty list of purchases
  await expect(cost.getByTestId('sale-cost-unmatched')).toContainText('ไม่พบรายการซื้อ');
  await expect(cost.getByTestId('sale-cost-lots')).toHaveCount(0);
  // a purchase has no such section
  await page.keyboard.press('Escape');
  await ofType('BUY').first().click();
  await expect(page.getByTestId('tx-detail')).toBeVisible();
  await expect(page.getByTestId('sale-cost')).toHaveCount(0);
});

test('M9: the yearly totals from the Dime app are compared with the records', async ({ page }) => {
  await importNotes(page);
  await page.goto('/tax');
  await openStep(page, 'step-money');
  await addMovement(page, { date: '2025-01-15', kind: 'THB_TO_USD', usd: '1000', thb: '34500' });
  await addMovement(page, { date: '2025-03-20', kind: 'USD_TO_THB', usd: '200', thb: '6800' });
  // the old link to the annual tool lands on the cross-checks, which now hold it
  await page.goto('/tax?tool=annual');
  await expect(page.getByTestId('tax-tool-panel-checks')).toBeVisible();
  const card = page.getByTestId('annual-card');
  await card.getByTestId('annual-sentOutUSD').fill('1000');
  await card.getByTestId('annual-broughtInUSD').fill('500');
  await saved(page, 'annual-status');
  await expect(card.getByTestId('annual-status-sentOutUSD')).toHaveText('ตรงกัน');
  await expect(card.getByTestId('annual-status-broughtInUSD')).toHaveText('Dime มากกว่า');
  await expect(card.getByTestId('annual-status-sentOutTHB')).toHaveText('ยังไม่กรอก');
  await expect(card.getByTestId('annual-hint-broughtIn')).toContainText('$300.00');
  await page.reload();
  await expect(page.getByTestId('annual-sentOutUSD')).toHaveValue('1,000');
});

test('amount fields group thousands as you type and hand back the bare number', async ({ page }) => {
  await importNotes(page);
  await page.goto('/tax?tool=annual');
  const field = page.getByTestId('annual-card').getByTestId('annual-sentOutUSD');
  await expect(field).toHaveAttribute('inputmode', 'decimal');
  await field.pressSequentially('1234567.5');
  await expect(field).toHaveValue('1,234,567.5');
  // the caret stays after the digit typed in the middle, not thrown to the end
  // Caret to the very start without the Home key: on macOS Chromium it scrolls instead of moving the caret.
  await field.evaluate((el: HTMLInputElement) => el.setSelectionRange(0, 0));
  await field.press('ArrowRight');
  await field.pressSequentially('9');
  await expect(field).toHaveValue('19,234,567.5');
  await field.press('ArrowRight');
  await field.press('Backspace'); // right after a comma: removes the 9, not the comma
  await expect(field).toHaveValue('1,234,567.5');
  await field.fill('2,500,000'); // a pasted amount with commas is accepted
  await expect(field).toHaveValue('2,500,000');
});

test('M9: Dime! Save and FCD statements are imported in step 2 and feed the money sent abroad', async ({ page }) => {
  await importNotes(page);
  await page.goto('/tax');
  await openStep(page, 'step-money');
  await expect(page.getByTestId('deposit-import')).toContainText('ขอรายการเดินบัญชี');
  await page
    .getByTestId('deposit-file-input')
    .setInputFiles([fixture('kkp', 'KKP_STATEMENT_save.pdf'), fixture('kkp', 'KKP_STATEMENT_fcd.pdf')]);
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('deposit-import-result')).toContainText('2');
  await openStep(page, 'step-money');
  const card = page.getByTestId('deposit-card');
  await expect(card).toContainText('Dime! Save');
  await expect(card).toContainText('Dime! FCD');
  // 2 KKAPI top-ups + 2 FCD → Dime transfers; the rest are not foreign investment money
  await expect(card.getByTestId('deposit-summary')).toContainText('ใช้ 4 รายการ');
  // what was skipped and why sits behind the ⓘ
  await card.getByTestId('deposit-summary-info').click();
  await expect(card.getByTestId('deposit-summary-info-text')).toContainText('แลกเงินระหว่าง Save กับ FCD 2');
  await page.keyboard.press('Escape');
  await expect(card.getByTestId('deposit-summary-info-text')).toHaveCount(0);
  await expect(page.getByTestId('deposit-review')).toHaveCount(0);
  // the derived rows are listed, read-only, next to what the user records
  const table = page.getByTestId('move-table');
  await expect(table.locator('tr[data-testid^="move-row-dep_"]')).toHaveCount(3);
  await expect(table).toContainText('฿4,999.00');
  await expect(table).toContainText('$60.00');
  await expect(table.getByText('จาก statement').first()).toBeVisible();
  // a long list scrolls in its own named box; once statements are in, the how-to folds to one line
  await expect(page.getByRole('region', { name: 'รายการเงินเข้าออก' })).toBeVisible();
  expect(await table.evaluate((el) => getComputedStyle(el).overflowY)).toBe('auto');
  await page.reload();
  await openStep(page, 'step-money');
  await expect(page.getByTestId('deposit-import')).not.toHaveAttribute('open', '');
  await expect(page.getByTestId('deposit-import')).toContainText('นำเข้ารายการเดินบัญชีเพิ่ม');
  await page.getByTestId('deposit-info').click();
  await expect(page.getByTestId('deposit-info-text')).toContainText('รายการจริงแทนเงินต้นประมาณการ');
  // the tip opens inside the step without folding it
  await expect(page.getByTestId('step-money')).toHaveAttribute('open', '');
  // the cross-checks tool reads the same statements
  await page.goto('/tax?tool=checks');
  const checks = page.getByTestId('checks');
  await expect(checks.getByTestId('checks-continuity')).toContainText('ไม่มีช่วงที่ขาด');
  // every check at a glance, each a jump to its section
  const overview = checks.getByTestId('checks-overview');
  await expect(overview.getByTestId('checks-jump-continuity')).toContainText('ตรงกัน');
  await expect(overview.getByTestId('checks-jump-cash')).toContainText('ยังไม่มีข้อมูล');
  await overview.getByTestId('checks-jump-topups').click();
  await expect(checks.getByTestId('checks-topups')).toBeInViewport();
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

test('after an update a popup offers to read old files again, with one password', async ({ page }) => {
  await page.goto('/import');
  await page.getByTestId('file-input').setInputFiles([...pdfFixtures(), fixture('kkp', 'KKP_STATEMENT_save.pdf')]);
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible();
  await ageStoredStatement(page);

  await page.goto('/tax'); // the app opening again, as after an update
  await expect(page.getByTestId('reread-popup')).toBeVisible();
  await page.getByTestId('reread-popup-run').click();
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('reread-popup-done')).toContainText('1');
  await page.getByTestId('reread-popup-close').click();
  await expect(page.getByTestId('reread-popup')).toHaveCount(0);
  await expect(page.getByTestId('reread')).toHaveCount(0);
});

test('M9: statements read by an older version are read again from the stored file, without picking it', async ({
  page,
}) => {
  await page.goto('/import');
  await page.getByTestId('file-input').setInputFiles([...pdfFixtures(), fixture('kkp', 'KKP_STATEMENT_save.pdf')]);
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible();
  await ageStoredStatement(page);

  // the popup offers it first on load; "Later" leaves the banner, which offers it too, with one password
  await page.goto('/tax');
  await page.getByTestId('reread-popup-later').click();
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

test('a link to a step opens that step, even when an earlier one is waiting', async ({ page }) => {
  await importNotes(page);
  await page.goto('/tax#step-dividends');
  await expect(page.getByTestId('tax-summary')).toBeVisible();
  await expect(page).toHaveURL(/#step-dividends$/);
  await expect(page.getByTestId('step-dividends')).toHaveAttribute('open', '');
  await expect(page.getByTestId('step-year')).not.toHaveAttribute('open', '');
});

test('W-8BEN: Dime renews it, so the only warning is a dividend withheld at about 30%', async ({ page }) => {
  await importNotes(page);
  await page.goto('/tax?tool=settings');
  await expect(page.getByTestId('w8ben-card')).toContainText('อัตโนมัติ');
  await page.keyboard.press('Escape');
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
  // an open ⓘ near the right edge stays on screen
  await page.goto('/tax');
  const tip = page.getByTestId('step-money-info');
  await tip.click();
  const text = page.getByTestId('step-money-info-text');
  await expect(text).toBeVisible();
  const box = (await text.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(360);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test('Thai dividends: add one, see the FINAL vs INCLUDE comparison, switch to INCLUDE', async ({ page }) => {
  await importNotes(page);
  await page.getByRole('link', { name: 'ภาษี' }).click();
  await openStep(page, 'step-dividends');
  await page.getByTestId('thdiv-add').click();
  const form = page.getByTestId('thdiv-form');
  // An empty form: one tap on save marks every missing field at once, the company tax rate too.
  await form.getByTestId('thdiv-save').click();
  await expect(form.getByTestId('thdiv-rate-error')).toBeVisible();
  for (const id of ['thdiv-symbol', 'thdiv-date', 'thdiv-gross'])
    await expect(form.getByTestId(id)).toHaveAttribute('aria-invalid', 'true');
  await form.getByTestId('thdiv-symbol').fill('ptt');
  await form.getByTestId('thdiv-date').fill('2026-05-10');
  await form.getByTestId('thdiv-gross').fill('10000');
  await expect(form.getByTestId('thdiv-wht')).toHaveValue('1,000');
  // No default company tax rate: saving without one is refused and points to the 50 ทวิ.
  await expect(form.getByTestId('thdiv-rate')).toHaveValue('');
  await form.getByTestId('thdiv-save').click();
  await expect(form.getByTestId('thdiv-rate-error')).toBeVisible();
  await expect(form).toBeVisible();
  await form.getByTestId('thdiv-rate').selectOption('20');
  await form.getByTestId('thdiv-save').click();
  await expect(form).toBeHidden();
  await expect(page.getByTestId('thdiv-total-credit')).toContainText('2,500');
  await expect(page.getByTestId('thdiv-total-assessable')).toContainText('12,500');
  await expect(page.getByTestId('thdiv-compare')).toBeVisible();
  await page.getByTestId('thdiv-opt-INCLUDE').click();
  await expect(page.getByTestId('thdiv-opt-INCLUDE')).toBeChecked();
  await expect(page.getByTestId('thdiv-option')).toContainText('2569');
  // The year form was mounted before the choice: its auto-save must not put the option back to FINAL.
  await openStep(page, 'step-year');
  await page.getByTestId('tax-days').fill('300');
  await saved(page, 'tax-year-status');
  await page.reload();
  await openStep(page, 'step-dividends');
  await expect(page.getByTestId('thdiv-opt-INCLUDE')).toBeChecked();
});

test('dividend add buttons: same size, full width under the title on a phone @mobile', async ({ page }) => {
  await importNotes(page);
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/tax');
  await openStep(page, 'step-dividends');
  const boxes = await Promise.all(
    ['div-add', 'thdiv-add'].map(async (id) => {
      const button = page.getByTestId(id);
      await expect(button).toBeVisible();
      const title = button.locator('xpath=../h2'); // the header holds the title and its button
      return { button: (await button.boundingBox())!, title: (await title.boundingBox())! };
    }),
  );
  const [foreign, thai] = boxes;
  expect(Math.abs(foreign!.button.height - thai!.button.height)).toBeLessThan(1);
  expect(Math.abs(foreign!.button.width - thai!.button.width)).toBeLessThan(1);
  expect(foreign!.button.height).toBeGreaterThanOrEqual(40); // h-11 (2.75rem); the root font is 15 px on phones
  for (const b of boxes) expect(b.button.y).toBeGreaterThanOrEqual(b.title.y + b.title.height); // own row
});
