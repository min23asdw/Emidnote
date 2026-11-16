import { expect, test, type Locator, type Page } from '@playwright/test';
import { freshApp } from './helpers';

test.beforeEach(async ({ page }) => freshApp(page));

/** Counts green-ish and red-ish pixels across the widget's canvases (runs in the page). */
function inkColours(cs: Element[]): { green: number; red: number } {
  let green = 0;
  let red = 0;
  for (const el of cs) {
    const c = el as HTMLCanvasElement;
    const g = c.getContext('2d');
    if (!g || c.width === 0 || c.height === 0) continue;
    const d = g.getImageData(0, 0, c.width, c.height).data;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3]! < 40) continue;
      const [r, gr, b] = [d[i]!, d[i + 1]!, d[i + 2]!];
      if (gr > r + 30 && gr > b) green++;
      else if (r > gr + 30 && r > b) red++;
    }
  }
  return { green, red };
}

async function openHeatmap(page: Page): Promise<Locator> {
  await page.goto('/?sample=1');
  const w = page.getByTestId('widget-heatmap');
  await w.scrollIntoViewIfNeeded();
  await expect(w.locator('canvas').first()).toBeVisible();
  return w;
}

const colours = (w: Locator) => w.locator('canvas').evaluateAll(inkColours);

test('calendar modes: green buys, red sells, both split; title and table follow @mobile', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const w = await openHeatmap(page);

  // default: buys only, green
  await expect(w.getByTestId('heatmap-mode-buy')).toHaveAttribute('aria-pressed', 'true');
  await expect(w).toContainText('ปฏิทินการซื้อ');
  await expect.poll(async () => (await colours(w)).green).toBeGreaterThan(0);
  expect((await colours(w)).red).toBe(0);

  // sells only, red
  await w.getByTestId('heatmap-mode-sell').click();
  await expect(w.getByTestId('heatmap-mode-sell')).toHaveAttribute('aria-pressed', 'true');
  await expect(w).toContainText('ปฏิทินการขาย');
  await expect.poll(async () => (await colours(w)).red).toBeGreaterThan(0);
  await expect.poll(async () => (await colours(w)).green).toBe(0);

  // both: green and red in the same calendar
  await w.getByTestId('heatmap-mode-both').click();
  await expect(w).toContainText('ปฏิทินการซื้อขาย');
  await expect
    .poll(async () => {
      const c = await colours(w);
      return c.green > 0 && c.red > 0;
    })
    .toBe(true);

  // the table fallback gets a buy and a sell column
  await w.getByTestId('toggle-table-heatmap').click();
  const head = w.getByTestId('table-heatmap').locator('thead');
  await expect(head).toContainText('ซื้อ');
  await expect(head).toContainText('ขาย');
  await w.getByTestId('toggle-table-heatmap').click();

  // the toggle never pushes the page sideways (phone)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await w.screenshot({ path: `test-results/heatmap-both-${test.info().project.name}.png` });
  expect(errors).toEqual([]);
});
