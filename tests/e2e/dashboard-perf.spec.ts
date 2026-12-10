import { expect, test } from '@playwright/test';
import { freshApp } from './helpers';
import { longTasks, observeLongTasks, seed, topSelf } from './perf-helpers';

/**
 * Dashboard performance on a realistic ledger, seeded straight into IndexedDB: documents carry their parsed rows
 * like real ones do, and ~87 tickers over two years (the owner's real shape). Reports load and filter timings and
 * main-thread long tasks.
 */
const ROWS = Number(process.env.E2E_DASH_ROWS ?? 2_000);

test(`dashboard with ${ROWS} rows: load and filter timings`, async ({ page }) => {
  test.setTimeout(300_000);
  await freshApp(page);
  await seed(page, ROWS);
  await observeLongTasks(page);

  const loadCdp = process.env.E2E_PROFILE === 'load' ? await page.context().newCDPSession(page) : null;
  if (loadCdp) {
    await loadCdp.send('Profiler.enable');
    await loadCdp.send('Profiler.setSamplingInterval', { interval: 200 });
    await loadCdp.send('Profiler.start');
  }
  const t0 = Date.now();
  await page.goto('/');
  await expect(page.getByTestId('kpi-invested')).toBeVisible({ timeout: 60_000 });
  const kpi = Date.now() - t0;
  // charts mount as they come near the viewport: first the ones on screen, then the rest while scrolling
  // Any chart, not a named one: which cards fit above the fold depends on the layout (the heatmap now sits below it).
  await expect(page.locator('[data-testid^=chart-] canvas').first()).toBeVisible({ timeout: 60_000 });
  const firstChart = Date.now() - t0;
  for (let y = 0; y < 12; y++) {
    await page.mouse.wheel(0, 700);
    await page.waitForTimeout(60);
  }
  // (buttons like chart-capital-back-more live inside a card and share the prefix, so they are not cards)
  // Every chart card has drawn its canvas. Counted against the cards on the page rather than a fixed number, so a
  // new chart doesn't break the test.
  const cards = page.locator('[data-testid^=chart-]:not(button)');
  const drawn = page.locator('[data-testid^=chart-]:not(button):has(canvas)');
  await expect
    .poll(async () => ({ cards: await cards.count(), missing: (await cards.count()) - (await drawn.count()) }), {
      timeout: 60_000,
    })
    .toMatchObject({ missing: 0 });
  expect(await drawn.count()).toBeGreaterThanOrEqual(14);
  const charts = Date.now() - t0;
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(500);
  const loadLong = await longTasks(page);
  if (loadCdp) console.log(topSelf((await loadCdp.send('Profiler.stop')).profile));

  const cdp = process.env.E2E_PROFILE === 'toggle' ? await page.context().newCDPSession(page) : null;
  if (cdp) {
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
    await cdp.send('Profiler.start');
  }
  const t1 = Date.now();
  await page.getByTestId('currency-USD').click();
  await expect(page.getByTestId('kpi-invested')).toContainText('$');
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))));
  const toggle = Date.now() - t1;
  await page.waitForTimeout(500);
  const toggleLong = await longTasks(page);
  if (cdp) {
    console.log(topSelf((await cdp.send('Profiler.stop')).profile));
  }

  const t2 = Date.now();
  await page.getByTestId('preset-12m').click();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))));
  const preset = Date.now() - t2;
  await page.waitForTimeout(500);
  const presetLong = await longTasks(page);

  // A colour edit in Settings must not make the worker re-read the ledger (only the colour store).
  const before = await page.evaluate(() => (window as unknown as { __dashMs: unknown[] }).__dashMs.length);
  await page.getByRole('link', { name: 'ตั้งค่า' }).first().click();
  await page.getByTestId('color-T00A').fill('#ff0000');
  await page.getByRole('link', { name: 'ภาพรวม' }).first().click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __dashMs: unknown[] }).__dashMs.length))
    .toBeGreaterThan(before);
  const colourOnly = await page.evaluate(
    () => (window as unknown as { __dashMs: { read: number }[] }).__dashMs.at(-1)!.read,
  );

  const sum = (xs: { duration: number }[]) => xs.reduce((s, x) => s + x.duration, 0);
  const max = (xs: { duration: number }[]) => Math.max(0, ...xs.map((x) => x.duration));
  const heap = await page.evaluate(
    () => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0,
  );
  console.log(
    JSON.stringify({
      rows: ROWS,
      kpiMs: kpi,
      firstChartMs: firstChart,
      allChartsAfterScrollMs: charts,
      load: { longTasks: loadLong.length, totalMs: Math.round(sum(loadLong)), maxMs: Math.round(max(loadLong)) },
      currencyToggleMs: toggle,
      toggle: {
        longTasks: toggleLong.length,
        totalMs: Math.round(sum(toggleLong)),
        maxMs: Math.round(max(toggleLong)),
      },
      presetMs: preset,
      preset: {
        longTasks: presetLong.length,
        totalMs: Math.round(sum(presetLong)),
        maxMs: Math.round(max(presetLong)),
      },
      heapMB: Math.round(heap / 1e6),
      colourEditWorkerReadMs: colourOnly,
      worker: await page.evaluate(() => (window as unknown as { __dashMs: unknown[] }).__dashMs),
    }),
  );
  // Guard rails at the real ledger's size (2,000 rows). Larger runs (E2E_DASH_ROWS) only report.
  if (ROWS <= 2_000) {
    expect(max(loadLong)).toBeLessThan(150);
    expect(max(toggleLong)).toBeLessThan(50);
    expect(max(presetLong)).toBeLessThan(100);
    expect(toggle).toBeLessThan(500);
    expect(colourOnly).toBeLessThan(15); // the colour store only, not every document and transaction
  }
});
