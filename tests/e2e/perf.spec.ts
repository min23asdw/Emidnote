import { expect, test } from '@playwright/test';
import { freshApp, perfFixtures, submitPassword, E2E_PASSWORD } from './helpers';

// Spec §13 M1: 1,000 files and the UI does not freeze (no main-thread long task ≥ 200ms).
test('imports 1,000 files without a long main-thread task', async ({ page }) => {
  test.setTimeout(600_000);
  const files = perfFixtures();
  await freshApp(page);
  await page.goto('/import');
  await page.evaluate(() => {
    const w = window as unknown as { __longTasks: number[] };
    w.__longTasks = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) w.__longTasks.push(e.duration);
    }).observe({ type: 'longtask', buffered: false });
  });

  const started = Date.now();
  await page.getByTestId('file-input').setInputFiles(files);
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible({ timeout: 540_000 });
  const seconds = (Date.now() - started) / 1000;

  await expect(page.getByTestId('import-summary')).toContainText(`${files.length * 2} รายการ`);
  const longTasks = await page.evaluate(() => (window as unknown as { __longTasks: number[] }).__longTasks);
  console.log(
    `${files.length} files in ${seconds.toFixed(1)}s; long tasks: ${longTasks.length}, max ${Math.max(0, ...longTasks).toFixed(0)}ms`,
  );
  expect(Math.max(0, ...longTasks)).toBeLessThan(200);
});
