/**
 * PDF preview for Review (spec §10.3.2 "เปิด PDF"). Runs pdf.js on the main thread with its worker loaded from our
 * own bundle (worker-src 'self'); nothing is fetched from elsewhere. Loaded lazily so the import path stays lean.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { groupLines } from '@/parsers/geometry';
import type { RawItem } from '@/domain/types';
import { needsLegacyPdfjs } from './compat';
import { plainBlob } from '@/db/blobCrypto';

type Pdfjs = typeof import('pdfjs-dist');
let lib: Promise<Pdfjs> | null = null;

function pdfjs(): Promise<Pdfjs> {
  lib ??= (async () => {
    const legacy = needsLegacyPdfjs();
    const [m, worker] = await Promise.all([
      legacy ? import('pdfjs-dist/legacy/build/pdf.mjs') : import('pdfjs-dist'),
      legacy
        ? import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')
        : import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]);
    m.GlobalWorkerOptions.workerSrc = worker.default;
    return m as Pdfjs;
  })();
  return lib;
}

export type OpenResult =
  | { kind: 'open'; doc: PDFDocumentProxy; close: () => Promise<void> }
  | { kind: 'password'; reason: 'NEED' | 'INCORRECT' }
  | { kind: 'error' };

/** Open stored bytes. A missing/wrong password is reported, never retried here (the UI asks the user). */
export async function openPdf(bytes: Blob, password?: string): Promise<OpenResult> {
  const m = await pdfjs();
  const task = m.getDocument({
    // M8: a stored PDF may be sealed (encryption at rest); it is opened only here, when shown.
    data: new Uint8Array(await (await plainBlob(bytes)).arrayBuffer()),
    ...(password !== undefined ? { password } : {}),
  });
  let reason: 'NEED' | 'INCORRECT' | null = null;
  task.onPassword = (_update: unknown, r: number) => {
    reason = r === 2 ? 'INCORRECT' : 'NEED';
    void task.destroy();
  };
  try {
    const doc = await task.promise;
    return { kind: 'open', doc, close: () => task.destroy() };
  } catch {
    return reason ? { kind: 'password', reason } : { kind: 'error' };
  }
}

/** Render one page into a canvas; returns the scale used, so overlays can map PDF points to pixels. */
export async function renderPage(
  doc: PDFDocumentProxy,
  pageNo: number,
  canvas: HTMLCanvasElement,
  width: number,
): Promise<number> {
  const page = await doc.getPage(pageNo);
  const base = page.getViewport({ scale: 1 });
  const scale = width / base.width;
  const vp = page.getViewport({ scale: scale * (window.devicePixelRatio || 1) });
  canvas.width = vp.width;
  canvas.height = vp.height;
  canvas.style.width = `${width}px`;
  canvas.style.height = `${base.height * scale}px`;
  await page.render({ canvas, viewport: vp }).promise;
  return scale;
}

/**
 * The raw text of one row (spec §8 "ดู raw text"): every text item within y ± half (PDF points from the top) on
 * that page, grouped into lines. Read from the PDF on demand; nothing is stored.
 */
export async function rowText(doc: PDFDocumentProxy, pageNo: number, y: number, half = 12): Promise<string[]> {
  const page = await doc.getPage(pageNo);
  const height = page.getViewport({ scale: 1 }).height;
  const content = await page.getTextContent();
  const items: RawItem[] = [];
  for (const i of content.items) {
    if (!('str' in i) || i.str.trim() === '') continue;
    const top = height - (i.transform[5] as number);
    if (Math.abs(top - y) > half) continue;
    items.push({ str: i.str, x: i.transform[4] as number, y: top, w: i.width, h: i.height });
  }
  return groupLines(items).map((l) => l.items.map((i) => i.str).join('  '));
}
