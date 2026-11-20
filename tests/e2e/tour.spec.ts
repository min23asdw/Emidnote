import { expect, test, type Page } from '@playwright/test';
import { routeFor, TOUR_STEPS } from '../../src/features/tour/steps';
import { E2E_PASSWORD, fixture, freshApp, pdfFixtures, submitPassword } from './helpers';

/** The demo database seeds on a first visit to a demo page: allow it time. */
const SEEK = { timeout: 30_000 };

test.beforeEach(async ({ page }) => freshApp(page));

const card = (page: Page) => page.getByTestId('tour-card');

/** Waits until the step is on screen with its target found (no spinner, no "missing" note), past any page intro. */
async function atStep(page: Page, id: string): Promise<void> {
  await expect(card(page)).toHaveAttribute('data-step', id, SEEK);
  await expect(card(page)).not.toHaveAttribute('inert');
  await expect(card(page).getByText('กำลังเปิดหน้า…')).toHaveCount(0, SEEK);
  await expect(card(page).getByText(/ยังไม่แสดงบนหน้าจอ/)).toHaveCount(0);
}

/** Phones have no section chips: steps forward with the arrow key until the stop is on screen. */
async function jumpTo(page: Page, id: string): Promise<void> {
  const at = TOUR_STEPS.findIndex((s) => s.id === id);
  const now = await card(page).getAttribute('data-step');
  const from = TOUR_STEPS.findIndex((s) => s.id === now);
  for (let i = from; i < at; i++) {
    await expect(card(page)).toHaveAttribute('data-step', TOUR_STEPS[i]!.id, SEEK);
    await page.keyboard.press('ArrowRight');
  }
  await atStep(page, id);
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
    if (step.id === 'prefs') await expect(card(page).getByTestId('tour-lang-th')).toHaveAttribute('aria-checked', 'true');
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
  const [x, y] = [box!.x + box!.width / 2, box!.y + box!.height / 2];
  // The tour's click area is over it (and the page cross-fade is over: during it every click goes to <html>).
  await page.waitForFunction(
    ([px, py]) => (document.elementFromPoint(px!, py!) as HTMLElement | null)?.dataset['testid'] === 'tour-hit',
    [x, y],
  );
  await page.mouse.click(x, y);
  await atStep(page, 'salesTab');
  await page.waitForTimeout(1_500);
  expect(downloads).toBe(0);

  // Esc closes the tour and gives the page back.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('tour')).toHaveCount(0);
  await expect(page.locator('#main')).not.toHaveAttribute('inert');
});

test('auto-advance: some stops are shorter than the default (user feedback, per stop)', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('emidnote.tourAuto', 'true'));
  await page.reload();
  await page.getByTestId('tour-start').click();
  // The step data drives the timer: each stop's bar runs for its own time, as set in the step list.
  for (const step of TOUR_STEPS.slice(0, 6)) {
    await atStep(page, step.id);
    await card(page).hover(); // holds the timer, so a short stop can't move on before it is read
    const timer = page.getByTestId('tour-timer');
    if (step.id === 'prefs') {
      await expect(timer).toHaveCount(0);
    } else {
      await expect(timer).toHaveCSS('animation-duration', `${step.autoMs / 1000}s`);
    }
    await page.getByTestId('tour-next').click();
  }
});

test('auto-advance: the first stop waits, then it moves on by itself, holds while hovered, and the button turns it off', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('emidnote.tourAuto', 'true'));
  await page.reload();
  await page.getByTestId('tour-start').click();
  // The first stop (language and theme) waits for the user: no timer, no button.
  await atStep(page, 'prefs');
  await expect(page.getByTestId('tour-timer')).toHaveCount(0);
  await expect(page.getByTestId('tour-auto')).toHaveCount(0);
  await page.mouse.move(2, 2);
  await page.waitForTimeout(6_000);
  await expect(card(page)).toHaveAttribute('data-step', 'prefs');

  // From the next stop on it plays by itself, also with the mouse left where Next was clicked (user feedback: that
  // counted as a hover and held the tour for good).
  await page.getByTestId('tour-next').click();
  await atStep(page, 'welcome');
  await expect(page.getByTestId('tour-timer')).toHaveCSS('animation-play-state', 'running');
  await expect(page.getByTestId('tour-auto')).toHaveAttribute('aria-pressed', 'true');
  await atStep(page, 'features');

  // Hovered: it stays put past the 5 s.
  await card(page).hover();
  await page.waitForTimeout(6_000);
  await expect(card(page)).toHaveAttribute('data-step', 'features');

  // Turned off: no timer, it stays put after the mouse leaves too; the choice is kept.
  await page.getByTestId('tour-auto').click();
  await expect(page.getByTestId('tour-auto')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('tour-timer')).toHaveCount(0);
  await page.mouse.move(2, 2);
  await page.waitForTimeout(6_000);
  await expect(card(page)).toHaveAttribute('data-step', 'features');
  expect(await page.evaluate(() => localStorage.getItem('emidnote.tourAuto'))).toBe('false');
});

test('keyboard: arrows move between stops and section chips jump', async ({ page }) => {
  await page.getByTestId('tour-start').click();
  await atStep(page, 'prefs');
  await page.keyboard.press('ArrowRight');
  await atStep(page, 'welcome');
  await page.keyboard.press('ArrowLeft');
  await atStep(page, 'prefs');
  await page.getByTestId('tour-section-tax').click();
  await atStep(page, 'taxSummary');
  await expect(page).toHaveURL(/\/tax$/);
});

test('Enter, Space and a tap where the hand points all go on', async ({ page }) => {
  await page.getByTestId('tour-start').click();
  await atStep(page, 'prefs');
  await page.keyboard.press('Enter');
  await atStep(page, 'welcome');
  // Focus off the Next button too: the keys still go on (the page itself is inert).
  await page.locator('body').evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press(' ');
  await atStep(page, 'features');
  await page.keyboard.press('ArrowRight');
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
  await atStep(page, 'prefs');
  await page.keyboard.press('Escape');

  await page.goto('/?sample=1');
  await page.getByTestId('sample-tour').click();
  await atStep(page, 'prefs');
});

test("with the user's own documents in, the tour shows their data, not the sample", async ({ page }) => {
  await page.goto('/import');
  await page.getByTestId('file-input').setInputFiles([...pdfFixtures(), fixture('Dime.mbox')]);
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible();
  await page.goto('/');

  await page.getByTestId('tour-start').click();
  for (const [i, step] of TOUR_STEPS.entries()) {
    await atStep(page, step.id);
    if (step.id === 'welcome') await expect(page.getByTestId('tour-body')).not.toContainText('ข้อมูลสมมติ');
    // Own documents, no market prices fetched: every page on the user's data except Experimental's sample.
    const want = routeFor(step, { documents: true, perf: false });
    expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(want);
    if (step.section === 'dashboard') expect(want).not.toContain('sample');
    if (i < TOUR_STEPS.length - 1) await page.getByTestId('tour-next').click();
  }
  await expect(card(page)).toContainText('เพิ่มใบยืนยันใหม่ได้ที่นี่');
  await expect(page.getByTestId('demo-banner')).toHaveCount(0);
});

test('@mobile the tour card fits the phone screen', async ({ page }) => {
  await page.getByTestId('tour-start').click();
  await jumpTo(page, 'taxReport');
  await expect(card(page).getByTestId('tour-pdf')).toBeVisible({ timeout: 5_000 });
  const vw = page.viewportSize()!.width;
  const box = (await card(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(vw);
  await expect(page.getByTestId('tour-next')).toBeInViewport();
});

test('@mobile the demo band hides while the tour runs, and X closes the tour on a phone', async ({ page }) => {
  test.skip(page.viewportSize()!.width >= 640, 'phone layout only');
  await page.goto('/transactions?sample=1');
  await expect(page.getByTestId('demo-banner')).toBeVisible(SEEK);
  await page.getByTestId('tour-start').click();
  await atStep(page, 'prefs');
  // User feedback: the band covered what the tour points at.
  await expect(page.getByTestId('demo-banner')).toHaveCount(0);
  // User feedback: on a phone the title sat over X and swallowed the tap. A real tap, not a forced click.
  await page.getByTestId('tour-close').tap();
  await expect(page.getByTestId('tour')).toHaveCount(0);
  // The tour's first stop is the Dashboard (no band there); back on a demo page the band shows again.
  await page.locator('header nav a[href="/transactions"]').click();
  await expect(page.getByTestId('demo-banner')).toBeVisible(SEEK);
});

test('@mobile on a phone the card is a bottom sheet below what it points at', async ({ page }) => {
  test.skip(page.viewportSize()!.width >= 640, 'phone layout only');
  await page.getByTestId('tour-start').click();
  // No section chips and no tuck button on a phone (user feedback: they wrapped and took room).
  await expect(page.getByTestId('tour-section-tax')).toBeHidden();
  await expect(page.getByTestId('tour-collapse')).toHaveCount(0);
  await jumpTo(page, 'charts');
  await page.keyboard.press('ArrowRight');
  const spot = page.locator('.tour-spot');

  // A page change first shows the page whole: the card steps aside and the page's header tab is lit.
  const tab = page.locator('header nav a[href="/transactions"]');
  await expect(card(page)).not.toBeInViewport();
  await expect
    .poll(async () => {
      const [s, t] = [await spot.boundingBox(), await tab.boundingBox()];
      return !!s && !!t && Math.abs(s.y + s.height / 2 - (t.y + t.height / 2)) < 4;
    })
    .toBe(true);

  // Then the card comes back up, docked at the bottom, and the lit target sits above it.
  await atStep(page, 'txExcel');
  await expect(card(page).getByTestId('tour-xlsx')).toBeVisible({ timeout: 5_000 });
  await expect(card(page)).toBeInViewport();
  await expect(page.getByTestId('tour-next')).toBeInViewport();
  await expect
    .poll(async () => {
      const [s, c] = [await spot.boundingBox(), await card(page).boundingBox()];
      return !!s && !!c && s.height > 0 && s.y + s.height <= c.y;
    })
    .toBe(true);
});

test('@mobile the opening story shows whole, and the last stop ends on one full-width button', async ({ page }) => {
  await page.getByTestId('tour-start').click();
  await atStep(page, 'prefs');
  await page.getByTestId('tour-next').click();
  await atStep(page, 'welcome');
  await expect(card(page).getByTestId('tour-story')).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('tour-next')).toBeInViewport();

  await jumpTo(page, 'import');
  const [finish, footer] = [page.getByTestId('tour-finish'), page.getByTestId('tour-again')];
  await expect(finish).toBeInViewport();
  await expect(footer).toBeInViewport();
  const [f, c] = [(await finish.boundingBox())!, (await card(page).boundingBox())!];
  expect(f.width).toBeGreaterThan(c.width * 0.8);
});

test('a first visit opens the tour at step 1, once', async ({ page }) => {
  // Cleared as the next document starts, not in the open page: its import count may still be loading, and a late
  // first-visit check there would start the tour on the old page and mark it seen.
  await page.addInitScript(() => {
    if (sessionStorage.getItem('tourFirstVisit')) return;
    sessionStorage.setItem('tourFirstVisit', '1');
    localStorage.removeItem('emidnote.tourSeen');
  });
  await page.reload();
  await atStep(page, 'prefs');
  await expect(card(page)).toContainText(`1 / ${TOUR_STEPS.length}`);

  await page.getByTestId('tour-close').click();
  await expect(page.getByTestId('tour')).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('tour-start')).toBeVisible();
  await expect(page.getByTestId('tour')).toHaveCount(0);
});

test('step 0 picks the language and the colour mode', async ({ page }) => {
  await page.getByTestId('tour-start').click();
  await atStep(page, 'prefs');
  await page.getByTestId('tour-theme-dark').click();
  await expect(page.locator('html')).toHaveClass(/(^| )dark( |$)/);
  await page.getByTestId('tour-theme-light').click();
  await expect(page.locator('html')).not.toHaveClass(/(^| )dark( |$)/);
  await page.getByTestId('tour-lang-en').click();
  await expect(card(page).locator('#tour-title')).toHaveText('Welcome to EmidNote');
  await expect(page.getByTestId('tour-lang-en')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('tour-next').click();
  await expect(card(page).locator('#tour-title')).toHaveText('What is EmidNote?');
});

test('@mobile a page change: the hand taps the header tab; a phone slides the card away, a PC keeps it docked', async ({ page }) => {
  await page.getByTestId('tour-start').click();
  await jumpTo(page, 'charts');
  const narrow = (page.viewportSize()?.width ?? 1280) < 640;
  const docked = async () => {
    const [b, vh] = [await card(page).boundingBox(), page.viewportSize()!.height];
    return !!b && Math.abs(b.y + b.height - (vh - 16)) < 4;
  };
  if (!narrow) await expect.poll(docked).toBe(true);
  await page.keyboard.press('ArrowRight');
  // On a PC as on a phone (user feedback): the page's header tab is lit and the hand taps it.
  const [spot, tab] = [page.locator('.tour-spot'), page.locator('header nav a[href="/transactions"]')];
  await expect
    .poll(async () => {
      const [s, t] = [await spot.boundingBox(), await tab.boundingBox()];
      return !!s && !!t && Math.abs(s.y + s.height / 2 - (t.y + t.height / 2)) < 4;
    })
    .toBe(true);
  await expect(page.getByTestId('tour-hand')).toHaveAttribute('data-mode', 'tap');
  if (narrow) {
    await expect(card(page)).not.toBeInViewport();
  } else {
    // No slide on PC (user feedback): the card never leaves its place at the bottom.
    await expect(card(page)).not.toHaveAttribute('inert');
    await expect(card(page)).toBeInViewport();
  }
  await atStep(page, 'txExcel');
  await expect(card(page)).toBeInViewport();
  if (!narrow) await expect.poll(docked).toBe(true);
});

test('@mobile the target stays below the header when the page shifts after it is brought in', async ({ page }) => {
  await page.getByTestId('tour-start').click();
  await jumpTo(page, 'txExcel');
  const below = async () =>
    page.evaluate(() => {
      const head = document.querySelector('header')!.getBoundingClientRect().bottom;
      const top = document.querySelector('[data-testid="export-xlsx"]')!.getBoundingClientRect().top;
      return top >= head;
    });
  await expect.poll(below).toBe(true);
  // A late shift (user feedback: on a real phone the button ended up under the header): the page scrolls on by itself.
  await page.evaluate(() => window.scrollBy({ top: 60, behavior: 'instant' }));
  await expect.poll(below).toBe(true);
});

test('auto-advance goes on after a page change on PC (the tab intro ends, the timer runs)', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('emidnote.tourAuto', 'true'));
  await page.reload();
  await page.getByTestId('tour-start').click();
  await page.getByTestId('tour-next').click();
  await page.mouse.move(1, 1);
  await page.getByTestId('tour-section-tax').click();
  await page.mouse.move(1, 1);
  await expect(card(page)).toHaveAttribute('data-step', 'taxSummary', SEEK);
  // taxSummary: 1.4 s intro + 4 s on the stop.
  await expect(card(page)).toHaveAttribute('data-step', 'taxReport', { timeout: 10_000 });
});
