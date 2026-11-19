import { expect, test, type Page } from '@playwright/test';
import { TOUR_STEPS } from '../../src/features/tour/steps';
import { freshApp } from './helpers';

/** The demo database seeds on a first visit to a demo page: allow it time. */
const SEEK = { timeout: 30_000 };

test.beforeEach(async ({ page }) => freshApp(page));

const card = (page: Page) => page.getByTestId('tour-card');

/** Waits until the step is on screen with its target found (no spinner, no "missing" note). */
async function atStep(page: Page, id: string): Promise<void> {
  await expect(card(page)).toHaveAttribute('data-step', id, SEEK);
  await expect(card(page).getByText('กำลังเปิดหน้า…')).toHaveCount(0, SEEK);
  await expect(card(page).getByText(/ยังไม่แสดงบนหน้าจอ/)).toHaveCount(0);
}

test('the tour walks Dashboard → Transactions → Tax → Experimental → Import and ends at Import', async ({ page }) => {
  await page.getByTestId('tour-start').click();

  const previews: Record<string, string> = {
    welcome: 'tour-story',
    txExcel: 'tour-xlsx',
    salesExcel: 'tour-sales-xlsx',
    taxReport: 'tour-pdf',
  };

  for (const [i, step] of TOUR_STEPS.entries()) {
    await atStep(page, step.id);
    expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(step.route);
    await expect(card(page)).toContainText(`${i + 1} / ${TOUR_STEPS.length}`);
    if (step.target) await expect(page.locator('.tour-spot')).toBeVisible();
    const preview = previews[step.id];
    // Previews behind a tap show once the hand has tapped.
    if (preview) await expect(card(page).getByTestId(preview)).toBeVisible({ timeout: 5_000 });
    if (step.id === 'features') await expect(card(page).locator('.tour-row')).toHaveCount(5);
    if (step.id === 'saleLots') {
      // Worded from the sale it opened: symbol, sell date and the purchase dates its cost came from.
      await expect(page.getByTestId('tour-body')).toContainText(/^ขาย \S+ วันที่ .+ ต้นทุนมาจากการซื้อ \d+ ครั้ง: /);
      await expect(page.locator('[data-tour-pick] [data-testid="sale-cost-lots"]')).toBeVisible();
    }
    if (i < TOUR_STEPS.length - 1) await page.getByTestId('tour-next').click();
  }

  await page.getByTestId('tour-finish').click();
  await expect(page.getByTestId('tour')).toHaveCount(0);
  await expect(page).toHaveURL(/\/import$/);
  // The page is usable again.
  await expect(page.locator('#main')).not.toHaveAttribute('inert');
});

test('while the tour runs, a click on the page never reaches it (no real download)', async ({ page }) => {
  let downloads = 0;
  page.on('download', () => downloads++);

  await page.getByTestId('tour-start').click();
  await page.getByTestId('tour-section-transactions').click();
  await atStep(page, 'txExcel');

  // A click elsewhere on the page lands on the invisible shield: nothing happens, the tour stays.
  const vh = page.viewportSize()!.height;
  await page.mouse.click(4, vh / 2);
  await expect(card(page)).toHaveAttribute('data-step', 'txExcel');
  // Keyboard: the page is inert, so its buttons can't take focus.
  await expect(page.locator('#main')).toHaveAttribute('inert', '');
  await expect(page.locator('header')).toHaveAttribute('inert', '');

  // A real mouse click right on the spotlit Excel button only goes on to the next stop: no file is made.
  const box = await page.getByTestId('export-xlsx').boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await atStep(page, 'salesTab');
  await page.waitForTimeout(1_500);
  expect(downloads).toBe(0);

  // Esc closes the tour and gives the page back.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('tour')).toHaveCount(0);
  await expect(page.locator('#main')).not.toHaveAttribute('inert');
});

test('keyboard: arrows move between stops and section chips jump', async ({ page }) => {
  await page.getByTestId('tour-start').click();
  await atStep(page, 'welcome');
  await page.keyboard.press('ArrowRight');
  await atStep(page, 'features');
  await page.keyboard.press('ArrowLeft');
  await atStep(page, 'welcome');
  await page.getByTestId('tour-section-tax').click();
  await atStep(page, 'taxSummary');
  await expect(page).toHaveURL(/\/tax$/);
});

test('Enter, Space and a tap where the hand points all go on', async ({ page }) => {
  await page.getByTestId('tour-start').click();
  await atStep(page, 'welcome');
  // Focus off the Next button too: the keys still go on (the page itself is inert).
  await page.keyboard.press('Enter');
  await atStep(page, 'features');
  await page.locator('body').evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press(' ');
  await atStep(page, 'kpi');
  // A click on the spotlit part of the page, where the hand is, is the same as Next.
  await page.getByTestId('tour-hit').click();
  await atStep(page, 'insights');
  // A focused Back button keeps its own meaning for Enter.
  await page.getByTestId('tour-prev').focus();
  await page.keyboard.press('Enter');
  await atStep(page, 'kpi');
});

test('the empty dashboard and the sample banner both start the tour', async ({ page }) => {
  await page.getByTestId('empty-tour').click();
  await atStep(page, 'welcome');
  await page.keyboard.press('Escape');

  await page.goto('/?sample=1');
  await page.getByTestId('sample-tour').click();
  await atStep(page, 'welcome');
});

test('@mobile the tour card fits the phone screen', async ({ page }) => {
  await page.getByTestId('tour-start').click();
  await page.getByTestId('tour-section-tax').click();
  await atStep(page, 'taxSummary');
  await page.getByTestId('tour-next').click();
  await atStep(page, 'taxReport');
  await expect(card(page).getByTestId('tour-pdf')).toBeVisible({ timeout: 5_000 });
  const vw = page.viewportSize()!.width;
  const box = (await card(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(vw);
  await expect(page.getByTestId('tour-next')).toBeInViewport();
});
