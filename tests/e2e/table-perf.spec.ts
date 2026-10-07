import { expect, test } from '@playwright/test';
import { freshApp } from './helpers';

const ROWS = Number(process.env.E2E_TABLE_ROWS ?? 20_000);
const PER_DOC = 20;

/**
 * Spec §13 M3: 20,000 rows scroll at 60fps. Synthetic rows go straight into IndexedDB (parsing 1,000 PDFs is the
 * M1 perf test's job), then the table is scrolled frame by frame while requestAnimationFrame timestamps are taken.
 */
test('20,000 rows scroll at ~60fps', async ({ page }) => {
  test.setTimeout(300_000);
  await freshApp(page);
  await page.goto('/transactions');
  await page.evaluate(
    async ({ rows, perDoc }) => {
      const db = await new Promise<IDBDatabase>((res, rej) => {
        const r = indexedDB.open('emidnote');
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      const tickers = ['AAPL', 'NVDA', 'TSM', 'GOOGL', 'MSFT', 'AMZN', 'META', 'SBLK', 'KO', 'BRK.B'];
      const tx = db.transaction(['documents', 'transactions'], 'readwrite');
      const docs = tx.objectStore('documents');
      const txs = tx.objectStore('transactions');
      for (let d = 0; d < rows / perDoc; d++) {
        const inv = `DIMEOS2025${String(d).padStart(10, '0')}`;
        const id = d.toString(16).padStart(64, '0');
        const day = `2025-${String((d % 12) + 1).padStart(2, '0')}-${String((d % 28) + 1).padStart(2, '0')}`;
        const parsedRows = [];
        for (let i = 0; i < perDoc; i++) {
          const orderId = String(100000 + i);
          const units = (0.1 + ((d * perDoc + i) % 97) / 10).toFixed(7);
          const gross = (Number(units) * 123.45).toFixed(2);
          const row = {
            id: `${inv}-${i}`,
            dedupeKey: `${inv}|${orderId}`,
            tradeKey: `${orderId}|${day}|BUY`,
            documentId: id,
            orderId,
            market: 'OFFSHORE',
            instrument: 'STOCK',
            tradeDate: day,
            settlementDate: day,
            type: i % 5 === 0 ? 'SEL' : 'BUY',
            symbol: tickers[(d + i) % tickers.length],
            exchangeMic: 'XNAS',
            units,
            unitPrice: '123.45',
            effectivePrice: '123.4500',
            currency: 'USD',
            gross: { ccy: gross, thb: (Number(gross) * 33).toFixed(2) },
            feeInclVat: { ccy: '0.10', thb: '3.30' },
            withholdingTax: { ccy: '0.00', thb: '0.00' },
            total: { ccy: gross, thb: (Number(gross) * 33 + 3.3).toFixed(2) },
            impliedFx: '33.0000',
            rowWarnings: [],
            source: { page: 1, y: 300 },
          };
          parsedRows.push(row);
          txs.put(row);
        }
        docs.put({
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
          pageCount: 1,
          taxInvoiceNo: inv,
          effectiveDate: day,
          validation: { issues: [] },
          status: 'OK',
          role: 'PRIMARY',
          parsedRows,
        });
      }
      await new Promise<void>((res, rej) => {
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
      });
      db.close();
    },
    { rows: ROWS, perDoc: PER_DOC },
  );

  await page.reload();
  await expect(page.getByTestId('tx-count')).toHaveAttribute('data-rows', String(ROWS), { timeout: 60_000 });
  const domRows = await page.getByTestId('tx-row').count();
  expect(domRows).toBeLessThan(100); // virtualised

  const result = await page.evaluate(async () => {
    const el = document.querySelector<HTMLElement>('[data-testid=tx-scroll]')!;
    const longTasks: number[] = [];
    const obs = new PerformanceObserver((l) => l.getEntries().forEach((e) => longTasks.push(e.duration)));
    obs.observe({ type: 'longtask', buffered: false });
    const stamps: number[] = [];
    const max = el.scrollHeight - el.clientHeight;
    await new Promise<void>((done) => {
      const step = (t: number) => {
        stamps.push(t);
        // ~2 screens per second downwards, like a fast flick, for 4 seconds
        el.scrollTop = Math.min(max, el.scrollTop + 450);
        if (stamps.length < 240 && el.scrollTop < max) requestAnimationFrame(step);
        else done();
      };
      requestAnimationFrame(step);
    });
    obs.disconnect();
    const deltas = stamps.slice(1).map((t, i) => t - stamps[i]!);
    const sorted = [...deltas].sort((a, b) => a - b);
    const duration = stamps.at(-1)! - stamps[0]!;
    return {
      frames: deltas.length,
      fps: (deltas.length / duration) * 1000,
      p95: sorted[Math.floor(sorted.length * 0.95)]!,
      worst: sorted.at(-1)!,
      longTasks,
      reached: el.scrollTop,
    };
  });
  console.log(
    `${ROWS} rows: ${result.frames} frames at ${result.fps.toFixed(1)} fps, p95 ${result.p95.toFixed(1)}ms, worst ${result.worst.toFixed(1)}ms, long tasks ${result.longTasks.length}`,
  );
  expect(result.fps).toBeGreaterThanOrEqual(55);
  expect(result.p95).toBeLessThan(20); // a 60fps frame is 16.7ms
  expect(await page.getByTestId('tx-row').count()).toBeLessThan(100);

  // Dragging a column edge must stay smooth too: only the header and <colgroup> change while dragging.
  await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __long: number[]; __stop: boolean };
    w.__frames = [];
    w.__long = [];
    w.__stop = false;
    new PerformanceObserver((l) => l.getEntries().forEach((e) => w.__long.push(e.duration))).observe({
      type: 'longtask',
      buffered: false,
    });
    const tick = (t: number) => {
      w.__frames.push(t);
      if (!w.__stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const th = page.getByTestId('th-symbol').locator('..');
  const before = (await th.boundingBox())!.width;
  const h = (await page.getByTestId('resize-symbol').boundingBox())!;
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 60; i++) await page.mouse.move(h.x + h.width / 2 + i * 3, h.y + h.height / 2);
  await page.mouse.up();
  const drag = await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __long: number[]; __stop: boolean };
    w.__stop = true;
    const d = w.__frames.slice(1).map((t, i) => t - w.__frames[i]!);
    const sorted = [...d].sort((a, b) => a - b);
    return { p95: sorted[Math.floor(sorted.length * 0.95)] ?? 0, worst: sorted.at(-1) ?? 0, long: w.__long };
  });
  console.log(
    `resize drag: p95 ${drag.p95.toFixed(1)}ms, worst ${drag.worst.toFixed(1)}ms, long tasks ${drag.long.length}`,
  );
  expect((await th.boundingBox())!.width).toBeGreaterThan(before + 150);
  expect(drag.long.filter((d) => d > 100)).toEqual([]);
  expect(drag.p95).toBeLessThan(34);

  // Typing in the search box: every key filters all rows, but the box itself must keep up with the fingers.
  const box = page.getByTestId('tx-search');
  await box.click();
  await page.evaluate(() => {
    const w = window as unknown as { __keys: number[]; __long: number[] };
    w.__keys = [];
    w.__long = [];
    new PerformanceObserver((l) => l.getEntries().forEach((e) => w.__long.push(e.duration))).observe({
      type: 'longtask',
      buffered: false,
    });
    // Event Timing (what INP is built on): from the key press to the next paint, so it shows when the typed
    // character appears, not when the deferred filtering behind it is done.
    new PerformanceObserver((l) =>
      l.getEntries().forEach((e) => e.name.startsWith('key') && w.__keys.push(e.duration)),
    ).observe({ type: 'event', durationThreshold: 16, buffered: false } as PerformanceObserverInit);
  });
  await box.pressSequentially('NVDA 10', { delay: 60 });
  await expect(page.getByTestId('tx-count')).not.toHaveAttribute('data-rows', String(ROWS));
  await page.waitForTimeout(300); // event entries are reported after the paint
  const typing = await page.evaluate(() => {
    const w = window as unknown as { __keys: number[]; __long: number[] };
    const sorted = [...w.__keys].sort((a, b) => a - b);
    return { median: sorted[sorted.length >> 1] ?? 0, worst: sorted.at(-1) ?? 0, long: w.__long };
  });
  console.log(
    `search typing (key to paint, entries over 16ms): median ${typing.median.toFixed(1)}ms, worst ${typing.worst.toFixed(1)}ms per key, long tasks ${typing.long.map(Math.round).join(',') || 0}`,
  );
  expect(typing.worst, 'search: keydown to painted character').toBeLessThan(50);
});
