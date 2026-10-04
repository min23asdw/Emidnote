import { expect, test, type Page } from '@playwright/test';
import { freshApp } from './helpers';

/**
 * Dashboard performance on a realistic ledger, seeded straight into IndexedDB: documents carry their parsed rows
 * like real ones do, and ~87 tickers over two years (the owner's real shape). Reports load and filter timings and
 * main-thread long tasks.
 */
const ROWS = Number(process.env.E2E_DASH_ROWS ?? 2_000);

async function seed(page: Page, rows: number): Promise<void> {
  await page.evaluate(async (n) => {
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open('emidnote');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const tx = db.transaction(['documents', 'transactions'], 'readwrite');
    const perDoc = 5;
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const tickers = Array.from(
      { length: 87 },
      (_, i) => `T${String(i).padStart(2, '0')}${String.fromCharCode(65 + (i % 26))}`,
    );
    for (let d = 0; d < n / perDoc; d++) {
      const day = new Date(Date.UTC(2024, 7, 26) + Math.floor((d / (n / perDoc)) * 760) * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const inv = `DIMEOS${day.replace(/-/g, '')}${String(d).padStart(6, '0')}`;
      const id = d.toString(16).padStart(64, '0');
      const fx = 32 + rnd() * 4;
      const parsedRows = [];
      for (let i = 0; i < perDoc; i++) {
        const sym = tickers[Math.floor(rnd() * rnd() * tickers.length)]!;
        const sell = rnd() < 0.12;
        const units = (0.05 + rnd() * 3).toFixed(7);
        const price = 20 + rnd() * 400;
        const gross = (Number(units) * price).toFixed(2);
        const fee = Math.max(0.01, Number(gross) * 0.0015).toFixed(2);
        const thb = (v: string) => (Number(v) * fx).toFixed(2);
        const total = (sell ? Number(gross) - Number(fee) : Number(gross) + Number(fee)).toFixed(2);
        const row = {
          id: `${inv}-${i}`,
          dedupeKey: `${inv}|${i}`,
          tradeKey: `${i}|${day}`,
          documentId: id,
          orderId: String(100000 + i),
          market: 'OFFSHORE',
          instrument: 'STOCK',
          tradeDate: day,
          settlementDate: day,
          type: sell ? 'SEL' : 'BUY',
          symbol: sym,
          exchangeMic: i % 2 ? 'XNAS' : 'XNYS',
          units,
          unitPrice: price.toFixed(2),
          effectivePrice: (Number(gross) / Number(units)).toFixed(10),
          currency: 'USD',
          gross: { ccy: gross, thb: thb(gross) },
          feeInclVat: { ccy: fee, thb: thb(fee) },
          withholdingTax: { ccy: '0.00', thb: '0.00' },
          total: { ccy: total, thb: thb(total) },
          impliedFx: fx.toFixed(4),
          rowWarnings: [],
          source: { page: 1, y: 300 },
        };
        parsedRows.push(row);
        tx.objectStore('transactions').put(row);
      }
      tx.objectStore('documents').put({
        id,
        fileName: `Dime_offshore_confirmationNote_${inv}.pdf`,
        fileSize: 1,
        docKey: inv,
        importedAt: '2026-10-04T00:00:00.000Z',
        importBatchId: 'perf',
        docType: 'OFFSHORE_CONFIRMATION_NOTE',
        parserId: 'dime.offshore.cn',
        parserVersion: 1,
        parseStatus: 'parsed',
        encrypted: true,
        pageCount: 2,
        taxInvoiceNo: inv,
        effectiveDate: day,
        fxNote: { rate: fx.toFixed(4), source: 'BOT_AVG_BUY_TT' },
        validation: { issues: [] },
        status: 'OK',
        role: 'PRIMARY',
        parsedRows,
        bytes: new Blob([new Uint8Array(60_000)], { type: 'application/pdf' }),
      });
    }
    await new Promise<void>((res, rej) => {
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
    db.close();
  }, rows);
}

type Profile = {
  nodes: { id: number; callFrame: { functionName: string; url: string; lineNumber: number } }[];
  samples?: number[];
  timeDeltas?: number[];
};

/** Self time per function from a CDP CPU profile, top 25. */
function topSelf(profile: Profile): string {
  const dt = new Map<number, number>();
  profile.samples?.forEach((id, i) => dt.set(id, (dt.get(id) ?? 0) + (profile.timeDeltas?.[i] ?? 0)));
  const self = new Map<string, number>();
  for (const n of profile.nodes) {
    const f = n.callFrame;
    const key = `${f.functionName || '(anon)'} ${f.url.split('/').pop()}:${f.lineNumber}`;
    self.set(key, (self.get(key) ?? 0) + (dt.get(n.id) ?? 0) / 1000);
  }
  return [...self]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 25)
    .map(([k, v]) => `${v.toFixed(0).padStart(6)}ms ${k}`)
    .join(String.fromCharCode(10));
}

async function observeLongTasks(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __long: { start: number; duration: number }[]; __dashMs: unknown[] };
    w.__long = [];
    w.__dashMs = [];
    new PerformanceObserver((l) =>
      l.getEntries().forEach((e) => w.__long.push({ start: e.startTime, duration: e.duration })),
    ).observe({
      type: 'longtask',
      buffered: true,
    });
  });
}

const longTasks = (page: Page) =>
  page.evaluate(() => (window as unknown as { __long: { start: number; duration: number }[] }).__long.splice(0));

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
  await expect(page.locator('[data-testid=chart-heatmap] canvas').first()).toBeVisible({ timeout: 60_000 });
  const firstChart = Date.now() - t0;
  for (let y = 0; y < 12; y++) {
    await page.mouse.wheel(0, 700);
    await page.waitForTimeout(60);
  }
  await expect(page.locator('[data-testid^=chart-]:has(canvas)')).toHaveCount(14, { timeout: 60_000 });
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
