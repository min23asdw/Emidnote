import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import Decimal from 'decimal.js';
import { dupOriginal, single, threeRows } from '../fixtures/cases';
import { fixture, freshApp, pdfFixtures, submitPassword, E2E_PASSWORD } from './helpers';

/** Every chart widget of spec §6.2 (#2–#13); KPIs (#1) and insights (#14) are checked separately. */
const WIDGETS = [
  'heatmap',
  'monthly',
  'monthlySell',
  'timeline',
  'treemap',
  'breakdown',
  'dbi',
  'dca',
  'fees',
  'fx',
  'capital',
  'sizes',
  'weekday',
  'sankey',
  'capital-back',
];

/** True when any canvas of the widget has a pixel that is not fully transparent (runs in the page). */
function anyCanvasHasInk(cs: Element[]): boolean {
  return cs.some((el) => {
    const c = el as HTMLCanvasElement;
    const g = c.getContext('2d');
    if (!g || c.width === 0 || c.height === 0) return false;
    const d = g.getImageData(0, 0, c.width, c.height).data;
    for (let i = 3; i < d.length; i += 4) if (d[i]! > 0) return true;
    return false;
  });
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 160)));
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  return errors;
}

test.beforeEach(async ({ page }) => freshApp(page));

test('empty dashboard offers import and sample data; every widget renders with a table fallback', async ({ page }) => {
  const errors = watchErrors(page);
  await expect(page.getByTestId('dashboard-empty')).toBeVisible();
  // A first visit (and a search engine) learns what the app does, and the index.html fallback text is gone.
  await expect(page.getByTestId('dashboard-features').getByRole('listitem')).toHaveCount(3);
  await expect(page.getByTestId('dashboard-features')).toContainText('ภาษีเงินได้จากต่างประเทศ');
  await expect(page.getByText('A local-only web app that turns')).toHaveCount(0);
  await page.getByTestId('try-sample').click();
  await expect(page.getByTestId('sample-banner')).toBeVisible();
  await expect(page.getByTestId('kpi-strip')).toBeVisible();
  await expect(page.getByTestId('insights')).toBeVisible();
  for (const id of WIDGETS) {
    const w = page.getByTestId(`widget-${id}`);
    await w.scrollIntoViewIfNeeded(); // charts are drawn when they come near the viewport
    await expect(w).toBeVisible();
    // a drawn chart (canvas) or, for the timeline, its SVG rows
    await expect(w.locator(id === 'timeline' ? '[data-testid=timeline-rows] li' : 'canvas').first()).toBeVisible();
    // a drawn chart must have pixels, not just exist
    if (id !== 'timeline')
      await expect
        .poll(() => w.locator('canvas').evaluateAll(anyCanvasHasInk), { message: `${id} canvas is blank` })
        .toBe(true);
    await w.getByTestId(`toggle-table-${id}`).click();
    await expect(w.getByTestId(`table-${id}`).locator('tbody tr').first()).toBeVisible();
    await w.getByTestId(`toggle-table-${id}`).click();
  }
  // sample data is never stored
  await page.getByRole('button', { name: /ออกจากข้อมูลตัวอย่าง/ }).click();
  await expect(page.getByTestId('dashboard-empty')).toBeVisible();
  expect(errors).toEqual([]);
});

test('filters: currency, period and ticker; widgets show their empty states', async ({ page }) => {
  await page.goto('/?sample=1');
  const invested = page.getByTestId('kpi-invested');
  await expect(invested).toContainText('฿');
  await page.getByTestId('currency-USD').click();
  await expect(invested).toContainText('$');

  await page.getByTestId('ticker-picker').click();
  await page.getByRole('button', { name: 'KO', exact: true }).click();
  await page.getByRole('button', { name: 'เสร็จ' }).click();
  await expect(page.getByTestId('kpi-tickers')).toHaveText('1');
  // Below the fold: charts off screen catch up with the filters when they scroll into view.
  await page.locator('[data-tile=timeline]').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('timeline-rows').locator('li')).toHaveCount(1);

  // a custom range with no trades
  await page.getByTestId('preset-custom').click();
  await page.getByLabel('ตั้งแต่').fill('2000-01-01');
  await page.getByLabel('ถึง').fill('2000-12-31');
  await expect(page.getByTestId('dashboard-filtered-empty')).toBeVisible();
});

test('real imports: KPIs match the ledger; drill-downs open the filtered Transactions page; PNG export', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.goto('/import');
  await page.getByTestId('file-input').setInputFiles([...pdfFixtures(), fixture('Dime.mbox')]);
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible();
  await page.getByRole('link', { name: 'ภาพรวม' }).first().click();
  await expect(page.getByTestId('kpi-counted')).toHaveText('6');
  await expect(page.getByTestId('kpi-buys')).toHaveText('5'); // 6 counted rows: 5 buys + 1 sale
  // net invested = money in − money out of the counted fixture rows (THB, to the satang)
  const thb = (x: string) => new Decimal(x.replace(/,/g, ''));
  const rows = [...single.rows, ...threeRows.rows, ...dupOriginal.rows];
  const net = rows.reduce(
    (a, r) => (r.type === 'SEL' ? a.minus(thb(r.total[1])) : a.plus(thb(r.total[1]))),
    new Decimal(0),
  );
  await expect(page.getByTestId('kpi-invested')).toContainText(
    `฿${net.toNumber().toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
  );
  await expect(page.getByTestId('kpi-tickers')).toHaveText('5'); // TSM, GOOGL, SBLK, AAPL, MSFT (KO is only sold)
  // few trades: widgets that need more data say so instead of drawing nothing
  await expect(page.getByTestId('empty-dca')).toBeVisible();

  await page.getByTestId('widget-monthly').scrollIntoViewIfNeeded();
  const [png] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('widget-monthly').getByRole('button', { name: 'ดาวน์โหลดเป็นรูป PNG' }).click(),
  ]);
  expect(png.suggestedFilename()).toMatch(/^emidnote-monthly-.*\.png$/);
  expect(
    fs
      .readFileSync(await png.path())
      .subarray(1, 4)
      .toString(),
  ).toBe('PNG');

  // timeline row → that ticker's trades
  await page.getByTestId('timeline-rows').getByRole('link').filter({ hasText: 'TSM' }).click();
  await expect(page).toHaveURL(/\/transactions\?q=TSM/);
  await expect(page.getByTestId('tx-search')).toHaveValue('TSM');
  await expect(page.getByTestId('tx-count')).toHaveAttribute('data-rows', '1');
  // a heatmap day → that day's trades (the link the calendar click navigates to)
  await page.goto('/transactions?date=2024-12-19');
  await expect(page.getByTestId('tx-count')).toHaveAttribute('data-rows', '3');
  expect(errors).toEqual([]);
});

test('PDFs dropped on the empty dashboard start an import', async ({ page }) => {
  const files = pdfFixtures().map((p) => ({
    name: p.split(/[\\/]/).pop()!,
    b64: fs.readFileSync(p).toString('base64'),
  }));
  const dt = await page.evaluateHandle((fs) => {
    const d = new DataTransfer();
    for (const f of fs) {
      const bytes = Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0));
      d.items.add(new File([bytes], f.name, { type: 'application/pdf' }));
    }
    return d;
  }, files);
  await page.getByTestId('dashboard-empty').dispatchEvent('drop', { dataTransfer: dt });
  await expect(page).toHaveURL(/\/import$/);
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible();
});

for (const width of [360, 768, 1280, 2560]) {
  test(`responsive at ${width}px: no horizontal scroll, all widgets on screen, light and dark`, async ({ page }) => {
    const errors = watchErrors(page);
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/?sample=1');
      await expect(page.getByTestId('widgets')).toBeVisible();
      for (const id of WIDGETS) await expect(page.getByTestId(`widget-${id}`)).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
      // every card fits the viewport width
      const widest = await page.$$eval('[data-testid^=widget-]', (els) =>
        Math.max(...els.map((e) => e.getBoundingClientRect().right)),
      );
      expect(widest).toBeLessThanOrEqual(width);
    }
    expect(errors).toEqual([]);
  });
}

test('ticker colours are stable across reloads and editable in Settings', async ({ page }) => {
  await page.goto('/import');
  await page.getByTestId('file-input').setInputFiles([...pdfFixtures(), fixture('Dime.mbox')]);
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible();
  const tsmDot = () =>
    page.getByTestId('timeline-rows').getByRole('link').filter({ hasText: 'TSM' }).locator('circle').first();
  await page.goto('/');
  await page.getByTestId('widget-timeline').scrollIntoViewIfNeeded();
  const auto = await tsmDot().getAttribute('fill');
  expect(auto).toMatch(/^#[0-9a-f]{6}$/);
  await page.reload();
  await page.getByTestId('widget-timeline').scrollIntoViewIfNeeded();
  await expect(tsmDot()).toHaveAttribute('fill', auto!);

  await page.goto('/settings#colors');
  await page.getByTestId('color-TSM').fill('#ff0000');
  await page.getByRole('link', { name: 'ภาพรวม' }).first().click();
  await page.getByTestId('widget-timeline').scrollIntoViewIfNeeded();
  await expect(tsmDot()).toHaveAttribute('fill', '#ff0000');

  // a sector chosen by the user: TSM moves to the energy tone and is counted as energy
  await page.goto('/settings');
  await page.getByTestId('colors-reset-all').click();
  await page.getByTestId('sector-TSM').selectOption('Energy');
  await page.getByRole('link', { name: 'ภาพรวม' }).first().click();
  await page.getByTestId('widget-timeline').scrollIntoViewIfNeeded();
  await expect(tsmDot()).not.toHaveAttribute('fill', auto!);
  const energy = (await tsmDot().getAttribute('fill'))!;
  const breakdown = page.getByTestId('widget-breakdown');
  await breakdown.scrollIntoViewIfNeeded();
  await breakdown.getByTestId('toggle-table-breakdown').click();
  await expect(breakdown.getByTestId('table-breakdown')).toContainText('พลังงาน');
  await page.goto('/settings');
  await page.getByTestId('sector-TSM').selectOption('Technology');
  await page.getByRole('link', { name: 'ภาพรวม' }).first().click();
  await page.getByTestId('widget-timeline').scrollIntoViewIfNeeded();
  await expect(tsmDot()).not.toHaveAttribute('fill', energy); // back in the technology tone (its next shade)
});

test('dragging in the colour picker previews only; the colour is saved once when the pick is done', async ({
  page,
}) => {
  await page.goto('/import');
  await page.getByTestId('file-input').setInputFiles(pdfFixtures());
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible();
  await page.goto('/settings#colors');
  const swatch = page.getByTestId('color-TSM');
  await expect(swatch).toBeVisible();
  const rev = () =>
    page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const r = indexedDB.open('emidnote');
          r.onsuccess = () => {
            const get = r.result.transaction('kv').objectStore('kv').get('tickerColors');
            get.onsuccess = () => {
              resolve((get.result?.value?.rev as number | undefined) ?? 0);
              r.result.close();
            };
          };
        }),
    );
  const before = await rev();
  // a drag: many `input` events, no `change`
  for (const c of ['#110000', '#330000', '#550000', '#770000', '#990000']) {
    await swatch.evaluate((el: HTMLInputElement, v) => {
      // set the value the way the browser's picker does, so React sees the change
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }, c);
  }
  await expect(swatch.locator('..')).toHaveCSS('background-color', 'rgb(153, 0, 0)'); // the swatch follows
  expect(await rev()).toBe(before); // nothing saved yet
  await swatch.evaluate((el: HTMLInputElement) => el.dispatchEvent(new Event('change', { bubbles: true })));
  await expect.poll(rev).toBe(before + 1); // saved once
});

test('charts can be hidden, resized and brought back; the layout survives a reload', async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/?sample=1');
  await expect(page.getByTestId('widget-heatmap')).toBeVisible();
  await page.getByTestId('bento-edit').click();
  await page.getByTestId('bento-hide-heatmap').click();
  await page.locator('[data-tile=bridge]').getByRole('button', { name: 'เต็มแถว' }).click();
  await page.getByTestId('bento-edit').click();
  await expect(page.getByTestId('widget-heatmap')).toHaveCount(0);

  await page.reload();
  await expect(page.getByTestId('widget-bridge')).toBeVisible();
  await expect(page.getByTestId('widget-heatmap')).toHaveCount(0);
  const grid = await page.getByTestId('widgets').boundingBox();
  const bridge = await page.locator('[data-tile=bridge]').boundingBox();
  expect(bridge!.width).toBeCloseTo(grid!.width, 0);

  await page.getByTestId('bento-edit').click();
  await page.getByTestId('bento-show-heatmap').click();
  await page.getByTestId('bento-reset').click();
  await page.getByTestId('bento-edit').click();
  await expect(page.getByTestId('widget-heatmap')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a chart dragged by mouse lifts, follows the pointer and lands in the new place, saved once on drop', async ({
  page,
}) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/?sample=1');
  await expect(page.getByTestId('widget-bridge')).toBeVisible();
  const order = () =>
    page
      .locator('[data-testid=widgets] > [data-tile]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-tile')));
  const saves = () => page.evaluate(() => (window as unknown as { __saves?: number }).__saves ?? 0);
  // Counts layout writes.
  await page.evaluate(() => {
    const w = window as unknown as { __saves: number };
    w.__saves = 0;
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k.startsWith('emidnote.layout')) w.__saves++;
      return setItem.call(this, k, v);
    };
  });
  const before = await order();
  expect(before.indexOf('balance')).toBeGreaterThan(before.indexOf('bridge'));

  await page.getByTestId('bento-edit').click();
  const balance = page.locator('[data-tile=balance]');
  await balance.locator('[data-drag-handle]').scrollIntoViewIfNeeded();
  const handle = (await balance.locator('[data-drag-handle]').boundingBox())!;
  // Tag the charts drawn so far (they mount when scrolled into view): a rebuilt chart would lose its tag.
  const kept = await page
    .locator('[data-testid=widgets] canvas')
    .evaluateAll((cs) => cs.map((c) => c.setAttribute('data-e2e-kept', '')).length);
  expect(kept).toBeGreaterThan(0);
  const start = { x: handle.x + 30, y: handle.y + handle.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 40, start.y - 20, { steps: 5 });

  // Lifted: floats above the grid, offset by the pointer.
  await expect(balance).toHaveClass(/shadow-2xl/);
  expect(await balance.evaluate((e) => e.style.transform)).toContain('translate3d');

  const target = (await page.locator('[data-tile=bridge]').boundingBox())!;
  await page.mouse.move(target.x + 80, target.y + 80, { steps: 20 });
  await expect.poll(async () => (await order()).indexOf('balance')).toBe(before.indexOf('bridge'));
  expect(await saves()).toBe(0); // reordered on screen only while dragging
  await page.mouse.up();

  await expect(balance).not.toHaveClass(/shadow-2xl/);
  await expect.poll(() => balance.evaluate((e) => e.style.transform)).toBe('');
  expect(await saves()).toBe(1);
  const after = await order();
  expect(after.indexOf('balance')).toBeLessThan(after.indexOf('bridge'));
  // The other charts were moved, not rebuilt.
  await expect(page.locator('[data-testid=widgets] canvas[data-e2e-kept]')).toHaveCount(kept);

  await page.getByTestId('bento-edit').click();
  await page.reload();
  await expect(page.getByTestId('widget-balance')).toBeVisible();
  expect(await order()).toEqual(after);

  await page.getByTestId('bento-edit').click();
  await page.getByTestId('bento-reset').click();
  expect(await order()).toEqual(before);
  expect(errors).toEqual([]);
});

test('a chart off screen picks up a filter change when it scrolls back into view', async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/?sample=1');
  const card = page.getByTestId('widget-bridge');
  const chart = card.locator('canvas').first();
  await card.scrollIntoViewIfNeeded();
  await expect(chart).toBeVisible();
  const pixels = () => chart.evaluate((c: HTMLCanvasElement) => c.toDataURL());
  await page.waitForTimeout(1200); // entry animation
  const thb = await pixels();

  // Far below it, switch the currency (clicked in place, so the page doesn't scroll back up).
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(300);
  await page.getByTestId('currency-USD').evaluate((b: HTMLElement) => b.click());
  await expect(page.getByTestId('kpi-invested')).toContainText('$');
  await page.waitForTimeout(800);
  expect(await pixels()).toBe(thb); // off screen: not redrawn yet

  await card.scrollIntoViewIfNeeded();
  await expect.poll(pixels, { timeout: 5000 }).not.toBe(thb);
  expect(errors).toEqual([]);
});
