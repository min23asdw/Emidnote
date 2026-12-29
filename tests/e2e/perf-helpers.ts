import type { Page } from '@playwright/test';

/**
 * Shared by the performance tests: a realistic ledger seeded straight into IndexedDB (documents carry their parsed
 * rows like real ones do, ~87 tickers over two years — the owner's real shape), CPU-profile summaries and long tasks.
 */
export async function seed(page: Page, rows: number): Promise<void> {
  // The seeded tickers have unanswered split questions, so the Dashboard would open the "confirm splits" dialog over
  // the page and block every click behind it. These runs measure speed, not that dialog: choose "Later" for this visit.
  await page.evaluate(() => sessionStorage.setItem('emidnote.split.later', '1'));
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

export type Profile = {
  nodes: { id: number; callFrame: { functionName: string; url: string; lineNumber: number } }[];
  samples?: number[];
  timeDeltas?: number[];
};

/** Self time per function from a CDP CPU profile, top 25. */
export function topSelf(profile: Profile): string {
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

export async function observeLongTasks(page: Page): Promise<void> {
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

export const longTasks = (page: Page) =>
  page.evaluate(() => (window as unknown as { __long: { start: number; duration: number }[] }).__long.splice(0));

/** Tax records on top of `seed`: 26 monthly statements, 24 transfers home and a 2025 tax year. */
export async function seedTaxExtras(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open('emidnote');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const tx = db.transaction(['documents', 'cash', 'taxYears'], 'readwrite');
    let total = 0;
    for (let k = 0; k < 26; k++) {
      const d = new Date(Date.UTC(2024, 7 + k + 1, 0)).toISOString().slice(0, 10);
      total += 4 + (k % 5) * 2;
      tx.objectStore('documents').put({
        id: `stmt${k}`.padStart(64, 's'),
        fileName: `Dime_monthly_statement_X_${k}.pdf`,
        fileSize: 1,
        docKey: `stmt${k}`,
        importedAt: '2026-10-04T00:00:00.000Z',
        importBatchId: 'perf',
        docType: 'OFFSHORE_MONTHLY_STATEMENT',
        parserId: 'dime.offshore.monthly@1',
        parserVersion: 1,
        parseStatus: 'unsupported',
        encrypted: true,
        pageCount: 6,
        validation: { issues: [] },
        status: 'OK',
        statement: {
          asOf: d,
          dividendsToDateUSD: total.toFixed(2),
          dividendsToDateTHB: (total * 33).toFixed(2),
          fxBot: '33',
        },
      });
    }
    for (let k = 0; k < 24; k++) {
      const d = new Date(Date.UTC(2024, 9 + k, 15)).toISOString().slice(0, 10);
      tx.objectStore('cash').put({
        id: `home${k}`,
        date: d,
        kind: 'USD_TO_THB',
        amountUSD: '300',
        fx: '33.5',
        isRemittanceToThailand: true,
        source: 'MANUAL',
      });
    }
    tx.objectStore('taxYears').put({
      year: 2025,
      residentDays: 300,
      otherIncome: [{ id: 'i', section: '40(1)', amount: '600000' }],
      deductions: [],
    });
    await new Promise<void>((res, rej) => {
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
    db.close();
  });
}
