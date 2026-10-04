import { expect, test, type Page } from '@playwright/test';
import { freshApp } from './helpers';
import { longTasks, observeLongTasks, seed, topSelf } from './perf-helpers';

/**
 * Tax page performance on a realistic ledger: the same seed as the Dashboard test, plus 26 monthly statements and
 * transfers home so the allocator, the statement dividends, the principal estimate and the sales report all work.
 * Reports timings and main-thread long tasks; E2E_PROFILE=tax prints a CPU profile of the slowest step.
 */
const ROWS = Number(process.env.E2E_TAX_ROWS ?? 2_000);

async function seedTaxExtras(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open('emidnote');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const tx = db.transaction(['documents', 'cash', 'taxYears'], 'readwrite');
    let total = 0;
    for (let k = 0; k < 26; k++) {
      const d = new Date(Date.UTC(2024, 7 + k + 1, 0)).toISOString().slice(0, 10);
      total += 4 + (k % 5) * 2;
      tx.objectStore('documents').put({
        id: `stmt${k}`.padStart(64, 's'),
        fileName: `Dime_monthly_statement_X_${k}.pdf`,
        fileSize: 1,
        docKey: `stmt${k}`,
        importedAt: '2026-10-04T00:00:00.000Z',
        importBatchId: 'perf',
        docType: 'OFFSHORE_MONTHLY_STATEMENT',
        parserId: 'dime.offshore.monthly@1',
        parserVersion: 1,
        parseStatus: 'unsupported',
        encrypted: true,
        pageCount: 6,
        validation: { issues: [] },
        status: 'OK',
        statement: {
          asOf: d,
          dividendsToDateUSD: total.toFixed(2),
          dividendsToDateTHB: (total * 33).toFixed(2),
          fxBot: '33',
        },
      });
    }
    for (let k = 0; k < 24; k++) {
      const d = new Date(Date.UTC(2024, 9 + k, 15)).toISOString().slice(0, 10);
      tx.objectStore('cash').put({
        id: `home${k}`,
        date: d,
        kind: 'USD_TO_THB',
        amountUSD: '300',
        fx: '33.5',
        isRemittanceToThailand: true,
        source: 'MANUAL',
      });
    }
    tx.objectStore('taxYears').put({
      year: 2025,
      residentDays: 300,
      otherIncome: [{ id: 'i', section: '40(1)', amount: '600000' }],
      deductions: [],
    });
    await new Promise<void>((res, rej) => {
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
    db.close();
  });
}

const settle = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))));
const worst = (l: { duration: number }[]) => Math.round(Math.max(0, ...l.map((x) => x.duration)));

test(`tax page with ${ROWS} rows: load, year switch, save, planner typing`, async ({ page }) => {
  test.setTimeout(300_000);
  await freshApp(page);
  await seed(page, ROWS);
  await seedTaxExtras(page);
  await observeLongTasks(page);

  const profile = process.env.E2E_PROFILE === 'tax' ? await page.context().newCDPSession(page) : null;
  if (profile) {
    await profile.send('Profiler.enable');
    await profile.send('Profiler.setSamplingInterval', { interval: 200 });
    await profile.send('Profiler.start');
  }
  const t0 = Date.now();
  await page.goto('/tax');
  await expect(page.getByTestId('tax-summary')).toBeVisible({ timeout: 60_000 });
  const load = Date.now() - t0;
  await page.waitForTimeout(500);
  const loadLong = await longTasks(page);
  if (profile) console.log(topSelf((await profile.send('Profiler.stop')).profile));

  const t1 = Date.now();
  await page.getByTestId('tax-year').selectOption('2025');
  await expect(page.getByTestId('tax-headline')).toContainText('2568');
  await settle(page);
  const year = Date.now() - t1;
  await page.waitForTimeout(300);
  const yearLong = await longTasks(page);

  // Saving the year form writes IndexedDB, so the live query re-reads and the whole engine runs again.
  const step = page.getByTestId('step-year');
  if ((await step.getAttribute('open')) === null) await step.locator('summary').click();
  const t2 = Date.now();
  await page.getByTestId('tax-days').fill('250');
  await page.getByTestId('tax-year-save').click();
  await expect(page.getByTestId('step-year')).toContainText('250');
  await settle(page);
  const save = Date.now() - t2;
  await page.waitForTimeout(300);
  const saveLong = await longTasks(page);

  await page.getByTestId('tax-tool-planner').click();
  await expect(page.getByTestId('plan-target')).toBeVisible();
  await longTasks(page);
  const t3 = Date.now();
  await page.getByTestId('plan-target').pressSequentially('150000', { delay: 30 });
  await expect(page.getByTestId('plan-answer')).toBeVisible();
  await settle(page);
  const typing = Date.now() - t3;
  const typingLong = await longTasks(page);

  await page.getByTestId('tax-tool-sales').click();
  const t4 = Date.now();
  await expect(page.locator('[data-testid^=sale-]').first()).toBeVisible();
  await settle(page);
  const sales = Date.now() - t4;
  const salesLong = await longTasks(page);

  const heap = await page.evaluate(
    () => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0,
  );
  console.log(
    JSON.stringify({
      rows: ROWS,
      loadMs: load,
      loadLongestTask: worst(loadLong),
      yearSwitchMs: year,
      yearLongestTask: worst(yearLong),
      saveMs: save,
      saveLongestTask: worst(saveLong),
      typingMs: typing,
      typingLongestTask: worst(typingLong),
      salesTabMs: sales,
      salesLongestTask: worst(salesLong),
      heapMB: Math.round(heap / 1e6),
    }),
  );

  // Guard rails at the real ledger size (the engine runs in a worker; E2E_TAX_ROWS=20000 reports without asserting).
  if (ROWS === 2_000) {
    expect(worst(loadLong), 'load: longest main-thread task').toBeLessThan(50);
    expect(worst(yearLong), 'year switch: longest task').toBeLessThan(50);
    expect(worst(saveLong), 'save: longest task').toBeLessThan(50);
    expect(worst(typingLong), 'planner typing: longest task').toBeLessThan(50);
    expect(sales, 'sales tab').toBeLessThan(500);
  }
});
