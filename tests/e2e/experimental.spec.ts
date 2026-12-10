import { expect, test, type Page } from '@playwright/test';
import { freshApp, pdfFixtures, submitPassword, E2E_PASSWORD } from './helpers';

// Experimental network use: nothing leaves the device until the user enters a key and agrees; then only
// api.twelvedata.com is asked, for weekly closes (answered here by a stub, so the test never touches the network).
/** A stub for Twelve Data: rising weekly closes since 2020 (USD/THB flat at 34), each answer after `delayMs`. */
async function stubTwelveData(page: Page, delayMs = 0): Promise<URL[]> {
  const asked: URL[] = [];
  await page.route('https://api.twelvedata.com/**', async (route) => {
    const url = new URL(route.request().url());
    asked.push(url);
    const symbol = url.searchParams.get('symbol')!;
    const values: { datetime: string; close: string }[] = [];
    for (let d = new Date('2019-12-30T00:00:00Z'); d <= new Date(); d.setUTCDate(d.getUTCDate() + 7)) {
      const close = symbol === 'USD/THB' ? 34 : 100 + values.length * 0.2;
      values.push({ datetime: d.toISOString().slice(0, 10), close: String(close) });
    }
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    await route.fulfill({ json: { meta: { symbol }, status: 'ok', values } });
  });
  return asked;
}

async function importAndOpen(page: Page): Promise<void> {
  await freshApp(page);
  const nav = page.getByRole('navigation', { name: 'เมนูหลัก' });
  await nav.getByRole('link', { name: 'นำเข้า', exact: true }).click();
  await page.getByTestId('file-input').setInputFiles(pdfFixtures());
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible();

  await nav.getByRole('link', { name: 'ใช้เครือข่าย (ทดลอง)', exact: true }).click();
  await expect(page.getByTestId('exp-network-note')).toBeVisible();
}

test('fetches weekly prices only after consent and draws the three performance charts', async ({ page }) => {
  const asked = await stubTwelveData(page);
  await importAndOpen(page);
  // No key yet: the key card first, then the same charts on the sample portfolio, marked as a sample.
  await expect(page.getByTestId('exp-nokey')).toBeVisible();
  await expect(page.getByTestId('sample-watermark')).toBeVisible();
  await expect(page.getByTestId('widget-exp-twr')).toBeVisible();
  const run = page.getByTestId('exp-run');
  await page.getByTestId('exp-api-key').fill('test-key');
  await expect(run).toBeDisabled();
  expect(asked).toEqual([]);
  // Nothing stored yet: nothing to clear.
  await expect(page.getByTestId('exp-clear')).toBeDisabled();

  await page.getByTestId('exp-consent').check();
  await run.click();
  await expect(page.getByTestId('exp-risk')).toBeVisible({ timeout: 30_000 });
  const charts = [
    'twr',
    'equity',
    'stack',
    'gain',
    'yearly',
    'drawdown',
    'path',
    'contrib',
    'hindsight',
    'capital',
    'flows',
    'rolling',
    'sales',
    'timing',
    'beta',
    'corr',
    'chase',
    'rr',
  ];
  for (const id of charts.map((c) => `exp-${c}`)) {
    await expect(page.getByTestId(`widget-${id}`)).toBeVisible({ timeout: 30_000 });
  }
  const symbols = asked.map((u) => u.searchParams.get('symbol'));
  expect(symbols).toEqual(expect.arrayContaining(['USD/THB', 'QQQ', 'SPY', 'GLD']));
  expect(
    asked.every((u) => u.searchParams.get('interval') === '1week' && u.searchParams.get('apikey') === 'test-key'),
  ).toBe(true);
  // Only symbols, the exchange and dates go out: no units, amounts or anything else.
  const keys = new Set(asked.flatMap((u) => [...u.searchParams.keys()]));
  expect([...keys].sort()).toEqual([
    'adjust',
    'apikey',
    'exchange',
    'interval',
    'order',
    'outputsize',
    'start_date',
    'symbol',
  ]);
  // Done: the key and consent fold away by themselves, "update prices" stays.
  await expect(page.getByTestId('exp-api-key')).toHaveCount(0);

  // Every series reaches this week: nothing to update, and the button says so instead of looking pressable.
  await expect(run).toBeDisabled();
  await expect(run).toHaveText('ราคาล่าสุดแล้ว');
  const before = asked.length;

  // Coming back after a reload: the charts are drawn from the stored prices at once, with no request and no click.
  await page.reload();
  await expect(page.getByTestId('exp-from-store')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('widget-exp-twr')).toBeVisible();
  // Set up already: the key and consent are folded away behind the settings button, the update button stays.
  await expect(page.getByTestId('exp-api-key')).toHaveCount(0);
  await expect(run).toHaveText('ราคาล่าสุดแล้ว');
  await expect(run).toBeDisabled();
  await page.getByTestId('exp-key-toggle').click();
  await expect(page.getByTestId('exp-consent')).toBeChecked();
  expect(asked.length).toBe(before);

  // Clearing asks first: cancelling keeps everything.
  await page.getByTestId('exp-clear').click();
  await page.getByTestId('exp-clear-cancel').click();
  await expect(page.getByTestId('exp-clear-confirm')).toHaveCount(0);
  await expect(page.getByTestId('widget-exp-twr')).toBeVisible();
  // Confirmed: the user's charts go at once, without a reload, and the same grid shows the sample, watermarked.
  await page.getByTestId('exp-clear').click();
  await page.getByTestId('exp-clear-confirm').click();
  await expect(page.getByTestId('exp-nokey')).toBeVisible();
  await expect(page.getByTestId('sample-watermark')).toBeVisible();
  await expect(run).toHaveText('ดึงราคาและวาดกราฟ');
  await expect(run).toBeEnabled();
  await expect(page.getByTestId('exp-clear')).toBeDisabled();
});

test('keeps fetching on other pages, with a progress pill that leads back to the charts', async ({ page }) => {
  await stubTwelveData(page, 700);
  await importAndOpen(page);
  await page.getByTestId('exp-api-key').fill('test-key');
  await page.getByTestId('exp-consent').check();
  await page.getByTestId('exp-run').click();
  await expect(page.getByTestId('exp-stage')).toBeVisible();
  await expect(page.getByTestId('exp-progress')).toContainText('กำลังดึง');

  const nav = page.getByRole('navigation', { name: 'เมนูหลัก' });
  await nav.getByRole('link', { name: 'ภาพรวม', exact: true }).click();
  const pill = page.getByTestId('exp-pill');
  await expect(pill).toContainText('ดึงราคา');
  await expect(pill).toContainText('ดึงราคาเสร็จแล้ว', { timeout: 30_000 });
  await pill.click();
  await expect(page.getByTestId('widget-exp-stack')).toBeVisible();
  // Seen: the pill is gone on the way back.
  await nav.getByRole('link', { name: 'ภาพรวม', exact: true }).click();
  await expect(pill).toHaveCount(0);
});

test('while fetching, each series plays on a fixed-height chart and the rest queue beside it', async ({ page }) => {
  test.setTimeout(60_000);
  // Slow answers: the first series is on the chart while the next ones are still on their way.
  await stubTwelveData(page, 1500);
  await importAndOpen(page);
  await page.getByTestId('exp-api-key').fill('test-key');
  await page.getByTestId('exp-consent').check();
  await page.getByTestId('exp-run').click();

  const showcase = page.getByTestId('exp-showcase');
  await expect(showcase).toBeVisible();
  const symbol = page.getByTestId('exp-showcase-symbol');
  await expect(symbol).toBeVisible({ timeout: 10_000 });
  await expect(showcase.locator('svg path').first()).toBeAttached();
  await expect(page.getByTestId('exp-showcase-queue').locator('li').first()).toBeVisible();
  await expect(page.getByTestId('exp-showcase-tip')).toHaveText(/\d/);

  // The next one goes in after its 7.5 s, and the card keeps its height.
  const first = await symbol.textContent();
  const height = (await showcase.boundingBox())!.height;
  await expect(symbol).not.toHaveText(first!, { timeout: 12_000 });
  expect((await showcase.boundingBox())!.height).toBe(height);
});

test('cancelling an update keeps what was fetched and draws from it', async ({ page }) => {
  const asked = await stubTwelveData(page, 300);
  await importAndOpen(page);
  await page.getByTestId('exp-api-key').fill('test-key');
  await page.getByTestId('exp-consent').check();
  await page.getByTestId('exp-run').click();
  await expect(page.getByTestId('exp-stage')).toBeVisible();
  await expect.poll(() => asked.length).toBeGreaterThan(5);
  await page.getByTestId('exp-cancel').click();

  await expect(page.getByTestId('exp-stage')).toHaveCount(0);
  // The series stored before the cancel are drawn at once, without asking again.
  const before = asked.length;
  await expect(page.getByTestId('exp-from-store')).toBeVisible();
  expect(asked.length).toBe(before);
});

test('the stock vs currency chart leads with the since-start split and the USD/THB move, by year or quarter @mobile', async ({
  page,
}) => {
  await freshApp(page);
  await page.goto('/experimental?sample=1');
  const title = page.getByRole('heading', { name: 'กำไรจากหุ้น vs จากค่าเงิน' });
  // The charts below the fold draw only once scrolled to.
  for (let i = 0; i < 30 && !(await title.isVisible()); i++) await page.mouse.wheel(0, 600);
  await title.scrollIntoViewIfNeeded();
  const summary = page.getByTestId('fxsplit-summary');
  await expect(summary).toContainText('ตั้งแต่เริ่ม (');
  await expect(summary).toContainText('ผลตอบแทนรวม (บาท)');
  await expect(summary).toContainText(/100 บาทตั้งต้น → [\d,]+\.\d บาท/);
  await expect(summary).toContainText(/USD\/THB \d+\.\d{2} → \d+\.\d{2}/);
  await expect(summary).toContainText(/บาท(อ่อน|แข็ง|แทบไม่ขยับ)/);
  await expect(page.getByTestId('chart-exp-fxsplit')).toBeVisible();
  // Quarterly: the same chart by quarter, and the table names quarters; the since-start split does not change.
  const before = await summary.innerText();
  await page.getByTestId('fxsplit-by-quarter').click();
  await expect(page.getByTestId('fxsplit-by-quarter')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('toggle-table-exp-fxsplit').click();
  await expect(
    page
      .getByTestId('widget-exp-fxsplit')
      .getByRole('cell', { name: /^Q[1-4] \d{4}$/ })
      .first(),
  ).toBeVisible();
  await page.getByTestId('toggle-table-exp-fxsplit').click();
  expect(await summary.innerText()).toBe(before);
});
