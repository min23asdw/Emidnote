import { expect, test } from '@playwright/test';
import { freshApp } from './helpers';

test.beforeEach(async ({ page }) => freshApp(page));

test('footer link opens the privacy, terms and legal page in both languages', async ({ page }) => {
  await page.getByTestId('legal-link').click();
  await expect(page).toHaveURL(/\/legal$/);
  const legal = page.getByTestId('legal');
  await expect(legal.getByRole('heading', { level: 1 })).toHaveText(/ความเป็นส่วนตัว/);
  await expect(legal).toContainText('ไม่มีส่วนเกี่ยวข้อง');
  await expect(legal).toContainText('Excel');
  await expect(legal.locator('#privacy')).toContainText('api.twelvedata.com');
  await page.getByRole('button', { name: /language|ภาษา/i }).click();
  await expect(legal.getByRole('heading', { level: 1 })).toHaveText('Privacy, terms and legal');
  await expect(legal.locator('#terms')).toContainText('provided as is');
});
