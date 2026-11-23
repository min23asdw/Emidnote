import { expect, test } from '@playwright/test';
import { freshApp, pdfFixtures, submitPassword, E2E_PASSWORD } from './helpers';

// Spec §9.1: zero egress. Every request must be a same-origin asset, and none may happen after load except
// the app's own code chunks (lazy pages, workers).
test('makes no request outside its own origin, before or after load', async ({ page, context, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const requests: string[] = [];
  context.on('request', (r) => requests.push(r.url()));
  // Nothing the app itself loads may be blocked by its own CSP (e.g. fonts inlined as data: URIs).
  const violations: string[] = [];
  page.on('console', (m) => m.text().includes('Content Security Policy') && violations.push(m.text().slice(0, 120)));
  await freshApp(page);
  await page.waitForLoadState('networkidle');
  // The service worker precaches the app's own files (manifest included); since M7 added the PDF chunks, that can
  // outlast "network idle". Let it finish, so "after load" only counts what the pages themselves fetch.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  const afterLoad = requests.length;

  const nav = page.getByRole('navigation', { name: 'เมนูหลัก' });
  await nav.getByRole('link', { name: 'นำเข้า', exact: true }).click();
  await page.getByTestId('file-input').setInputFiles(pdfFixtures());
  await submitPassword(page, E2E_PASSWORD);
  await expect(page.getByTestId('import-summary')).toBeVisible();
  // Every page, once there is data (Transactions, Review and Tax are disabled before an import).
  // Experimental network use included: it must not fetch anything until the user enters a key and agrees.
  for (const name of ['รายการ', 'ตรวจทาน', 'ภาษี', 'ใช้เครือข่าย (ทดลอง)', 'ตั้งค่า', 'ภาพรวม']) {
    await nav.getByRole('link', { name, exact: true }).click();
    // lazy chunks and workers start after the click: let each page settle before the next one, so late requests count
    await page.waitForLoadState('networkidle');
    await expect(page.locator('main')).toBeVisible();
  }

  const foreign = requests.filter((u) => !u.startsWith(origin) && !u.startsWith('data:') && !u.startsWith('blob:'));
  expect(foreign).toEqual([]);
  expect(violations).toEqual([]);
  const later = requests.slice(afterLoad).map((u) => new URL(u).pathname);
  // After load only the app's own built files may be fetched: lazily loaded pages and workers (code-split chunks).
  expect(later.filter((p) => !/^\/assets\/[\w.-]+\.(js|css)$/.test(p))).toEqual([]);
});

test('ships a CSP that blocks network connections', async ({ page }) => {
  await page.goto('/');
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  // The one exception: the opt-in Experimental network page may reach Twelve Data, nothing else.
  expect(csp).toContain("connect-src 'self' https://api.twelvedata.com https://api.massive.com;");
  expect(csp).toContain("default-src 'self'");
  // nothing may be allowed from anywhere via a wildcard or a scheme-wide source
  expect(csp).not.toMatch(/(^|[ ;])(\*|https?:|wss?:)(?=[ ;]|$)/);
  expect(csp).not.toContain("'unsafe-eval'");
  const blocked = await page.evaluate(async () => {
    try {
      await fetch('https://example.com/');
      return false;
    } catch {
      return true;
    }
  });
  expect(blocked).toBe(true);
  await page.goto('/settings');
  await expect(page.getByTestId('csp-status')).toContainText('CSP');
});

test('registers a service worker and a valid manifest (PWA)', async ({ page, request }) => {
  await page.goto('/');
  const manifest = await (await request.get('/manifest.webmanifest')).json();
  expect(manifest).toMatchObject({ name: 'EmidNote', display: 'standalone', start_url: '/' });
  expect(manifest.icons.map((i: { sizes: string }) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
  await page.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration()));
});
