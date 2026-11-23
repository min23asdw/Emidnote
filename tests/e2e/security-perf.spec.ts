import { MASK_GLYPHS } from '../../src/lib/maskState';
import { expect, test, type Page } from '@playwright/test';
import { freshApp } from './helpers';
import { longTasks, observeLongTasks, seed, seedTaxExtras } from './perf-helpers';

/**
 * What encryption at rest (M8) costs on the realistic ledger: switching on, unlocking, and the pages that read the
 * database (Transactions decrypts on the main thread; Dashboard and Tax in their workers). E2E_TAX_ROWS=20000 reports
 * without asserting.
 */
const ROWS = Number(process.env.E2E_TAX_ROWS ?? 2_000);
const PASS = 'synthetic perf passphrase';
/** E2E_NO_ENC=1: the same steps without encryption, as the baseline. */
const ENC = !process.env.E2E_NO_ENC;
const worst = (l: { duration: number }[]) => Math.round(Math.max(0, ...l.map((x) => x.duration)));

async function unlock(page: Page) {
  if (!ENC) return 0;
  await page.getByTestId('vault-pass').fill(PASS);
  const t0 = Date.now();
  await page.getByTestId('vault-unlock').click();
  await expect(page.getByTestId('lock-screen')).toHaveCount(0, { timeout: 60_000 });
  return Date.now() - t0;
}

test(`encryption at rest with ${ROWS} rows: switch on, unlock, pages`, async ({ page }) => {
  test.setTimeout(600_000);
  await freshApp(page);
  await seed(page, ROWS);
  await seedTaxExtras(page);
  await observeLongTasks(page);

  let switchOn = 0;
  let switchLong = 0;
  if (ENC) {
    await page.goto('/settings#encryption');
    await page.getByTestId('encryption-pass').fill(PASS);
    await page.getByTestId('encryption-again').fill(PASS);
    await page.getByTestId('encryption-ack').check();
    await longTasks(page);
    const t0 = Date.now();
    await page.getByTestId('encryption-on').click();
    await expect(page.getByTestId('encryption-off')).toBeVisible({ timeout: 300_000 });
    switchOn = Date.now() - t0;
    switchLong = worst(await longTasks(page));
  }

  await page.goto('/');
  const unlockMs = await unlock(page);
  await longTasks(page);
  const t1 = Date.now();
  await expect(page.getByTestId('kpi-strip')).toBeVisible({ timeout: 60_000 });
  const dash = Date.now() - t1;
  await page.waitForTimeout(500);
  const dashLong = worst(await longTasks(page));

  const nav = page.getByRole('navigation', { name: 'เมนูหลัก' });
  const t2 = Date.now();
  await nav.getByRole('link', { name: 'รายการ', exact: true }).click();
  await expect(page.locator('[data-testid=tx-row]').first()).toBeVisible({ timeout: 60_000 });
  const tx = Date.now() - t2;
  await page.waitForTimeout(300);
  const txLong = worst(await longTasks(page));

  const t3 = Date.now();
  await nav.getByRole('link', { name: 'ภาษี', exact: true }).click();
  await expect(page.getByTestId('tax-summary')).toBeVisible({ timeout: 60_000 });
  const tax = Date.now() - t3;
  await page.waitForTimeout(300);
  const taxLong = worst(await longTasks(page));

  console.log(
    JSON.stringify({
      rows: ROWS,
      encrypted: ENC,
      switchOnMs: switchOn,
      switchOnLongestTask: switchLong,
      unlockMs,
      dashboardMs: dash,
      dashboardLongestTask: dashLong,
      transactionsMs: tx,
      transactionsLongestTask: txLong,
      taxMs: tax,
      taxLongestTask: taxLong,
    }),
  );

  // Guard rails at the real size. The Dashboard's own ~55 ms task exists without encryption too (baseline run).
  if (ROWS === 2_000 && ENC) {
    expect(switchLong, 'switching on: longest main-thread task').toBeLessThan(50);
    expect(txLong, 'Transactions: longest main-thread task').toBeLessThan(50);
    expect(unlockMs, 'unlock').toBeLessThan(2_000);
  }
});

test(`mask toggle on the Dashboard with ${ROWS} rows: no remount, no layout shift, no long task`, async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await freshApp(page);
  await seed(page, ROWS);
  await observeLongTasks(page);
  await page.goto('/');
  await expect(page.getByTestId('kpi-strip')).toBeVisible({ timeout: 60_000 });
  const chart = page.getByTestId('widgets').locator('canvas').first();
  await expect(chart).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  // Tag the first chart's canvas: a remount would replace it.
  await chart.evaluate((el) => ((el as HTMLElement).dataset.probe = 'kept'));
  const layout = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[data-testid=widgets] > *, [data-testid=kpi-strip] > *')].map((e) => {
        const r = e.getBoundingClientRect();
        return [Math.round(r.top), Math.round(r.height)];
      }),
    );
  const before = await layout();
  await longTasks(page);

  const results: { ms: number; longest: number; shifted: boolean }[] = [];
  const glyph = new RegExp(`[${MASK_GLYPHS}]`, 'u');
  for (const expected of ['masked', 'shown']) {
    const t0 = Date.now();
    await page.getByTestId('mask-toggle').click();
    if (expected === 'masked') await expect(page.getByTestId('kpi-invested')).toContainText(glyph);
    else await expect(page.getByTestId('kpi-invested')).not.toContainText(glyph);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))));
    const ms = Date.now() - t0;
    await page.waitForTimeout(300);
    results.push({
      ms,
      longest: worst(await longTasks(page)),
      shifted: JSON.stringify(await layout()) !== JSON.stringify(before),
    });
    const now = await layout();
    now.forEach((v, i) => {
      if (JSON.stringify(v) !== JSON.stringify(before[i]))
        console.log(`SHIFT ${i}: ${JSON.stringify(before[i])} -> ${JSON.stringify(v)}`);
    });
  }
  const kept = await page.locator('[data-probe=kept]').count();
  console.log(JSON.stringify({ rows: ROWS, maskToggle: results, chartKept: kept === 1 }));

  expect(kept, 'charts are not re-created').toBe(1);
  for (const r of results) {
    expect(r.shifted, 'layout does not move').toBe(false);
    if (ROWS === 2_000) expect(r.longest, 'toggle: longest main-thread task').toBeLessThan(50);
  }
});
