import { expect, test } from '@playwright/test';
import { freshApp } from './helpers';

test.beforeEach(async ({ page }) => freshApp(page));

test('Import links to the Gmail guide: 10 steps with pictures that enlarge, and back to Import', async ({ page }) => {
  await page.goto('/import');
  await page.getByTestId('from-gmail').click();
  await expect(page).toHaveURL(/\/import\/gmail$/);
  const guide = page.getByTestId('gmail-guide');
  await expect(guide.getByRole('heading', { level: 1 })).toHaveText('นำเข้าจาก Gmail');
  await expect(guide.locator('[data-testid^="guide-step-"]')).toHaveCount(10);
  // every picture is bundled and loads (no network beyond the app's own assets)
  const images = guide.locator('li img');
  // ten steps, plus the new-label sub-step (3.1) inside step 3
  await expect(images).toHaveCount(11);
  await expect(page.getByTestId('guide-step-3').getByTestId('guide-substep-3.1')).toContainText('Dime');
  for (const img of await images.all()) {
    await img.scrollIntoViewIfNeeded();
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
  }
  // a picture opens full size and closes with Esc
  await page
    .getByTestId('guide-step-3')
    .getByRole('button', { name: /ขยายรูป/ })
    .first()
    .click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // the sender to search for is right there to copy
  await expect(page.getByTestId('guide-step-1')).toContainText('no-reply@dime.co.th');
  await page.getByTestId('guide-go-import').click();
  await expect(page).toHaveURL(/\/import$/);
  await expect(page.getByTestId('file-input')).toBeAttached();
});

test('Outlook is marked experimental and walks through the .eml way', async ({ page }) => {
  await page.goto('/import');
  await expect(page.getByTestId('from-outlook')).toContainText('ทดลอง');
  await page.getByTestId('from-outlook').click();
  const guide = page.getByTestId('outlook-guide');
  await expect(guide).toContainText('ทดลอง');
  await expect(guide).toContainText('from:no-reply@dime.co.th hasattachments:yes');
  await expect(guide.getByTestId('guide-step-6')).toBeVisible();
  // The demo video: beside the steps on a computer, above them on a phone.
  const video = await guide.getByTestId('outlook-video').boundingBox();
  const step1 = await guide.getByTestId('guide-step-1').boundingBox();
  const wide = page.viewportSize()!.width >= 1024;
  if (wide) expect(video!.x).toBeGreaterThan(step1!.x + step1!.width - 1);
  else expect(video!.y + video!.height).toBeLessThanOrEqual(step1!.y);
  await guide.getByRole('link', { name: 'ดูคู่มือ Gmail' }).click();
  await expect(page.getByTestId('gmail-guide')).toBeVisible();
});

test('the guides fit a 360px phone without horizontal scroll @mobile', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  for (const path of ['/import', '/import/gmail', '/import/outlook']) {
    await page.goto(path);
    await expect(page.locator('main h1')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
});
