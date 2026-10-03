import type { RawItem, RawPage } from '@/domain/types';

/** The subset of pdf.js we use; the browser build and Node's legacy build both satisfy it. */
export interface PdfjsLike {
  getDocument(src: {
    data: Uint8Array;
    password?: string;
    isEvalSupported?: boolean;
    disableFontFace?: boolean;
    useSystemFonts?: boolean;
    verbosity?: number;
  }): PdfLoadingTask;
}
export interface PdfLoadingTask {
  promise: Promise<PdfDocument>;
  onPassword: ((update: (password: string) => void, reason: number) => void) | null;
  destroy(): Promise<void>;
}
interface PdfDocument {
  numPages: number;
  getPage(n: number): Promise<PdfPage>;
}
interface PdfPage {
  getViewport(o: { scale: number }): { width: number; height: number };
  getTextContent(o?: { includeMarkedContent?: boolean }): Promise<{ items: unknown[] }>;
  cleanup(): void;
}
interface PdfTextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
}

/** pdf.js PasswordResponses: 1 = NEED_PASSWORD, 2 = INCORRECT_PASSWORD (spec §4.1). */
export type PasswordReason = 'NEED' | 'INCORRECT';
/** Resolve with a password to try, or null to give up on this file. */
export type PasswordProvider = (reason: PasswordReason) => Promise<string | null>;

export class PasswordSkippedError extends Error {
  constructor() {
    super('password not provided');
    this.name = 'PasswordSkippedError';
  }
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

function isTextItem(i: unknown): i is PdfTextItem {
  return typeof i === 'object' && i !== null && 'str' in i && 'transform' in i;
}

/** Look for an /Encrypt entry in the trailer (pdf.js does not expose it once a password is accepted). */
export function looksEncrypted(data: Uint8Array): boolean {
  // The trailer (or xref-stream dictionary) sits at the end; linearized files repeat it near the start.
  const latin1 = new TextDecoder('latin1');
  const tail = latin1.decode(data.subarray(Math.max(0, data.length - 64 * 1024)));
  return tail.includes('/Encrypt') || latin1.decode(data.subarray(0, 64 * 1024)).includes('/Encrypt');
}

export interface ExtractResult {
  pages: RawPage[];
  encrypted: boolean;
}

/**
 * Spec §4.1 steps 2–3: open with pdf.js (no eval, no font faces), ask `onPassword` when needed, and return every text
 * item with its position (y measured from the top of the page). The password is used for this call only.
 */
export async function extractPages(
  pdfjs: PdfjsLike,
  data: Uint8Array,
  opts: { password?: string; onPassword?: PasswordProvider } = {},
): Promise<ExtractResult> {
  const encrypted = looksEncrypted(data);
  const task = pdfjs.getDocument({
    data,
    ...(opts.password !== undefined ? { password: opts.password } : {}),
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
  });
  let skipped = false;
  task.onPassword = (update, reason) => {
    const ask = opts.onPassword;
    const answer = ask ? ask(reason === 2 ? 'INCORRECT' : 'NEED') : Promise.resolve(null);
    answer.then(
      (pw) => {
        if (pw === null) {
          skipped = true;
          void task.destroy();
        } else update(pw);
      },
      () => {
        skipped = true;
        void task.destroy();
      },
    );
  };

  let doc: PdfDocument;
  try {
    doc = await task.promise;
  } catch (e) {
    if (skipped) throw new PasswordSkippedError();
    throw e;
  }
  try {
    const pages: RawPage[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent({ includeMarkedContent: false });
      const items: RawItem[] = tc.items.filter(isTextItem).map((i) => ({
        str: i.str,
        x: round1(i.transform[4] ?? 0),
        y: round1(vp.height - (i.transform[5] ?? 0)),
        w: round1(i.width),
        h: round1(i.height),
      }));
      pages.push({ page: p, width: vp.width, height: vp.height, items: items.filter((i) => i.str.trim() !== '') });
      page.cleanup();
    }
    return { pages, encrypted };
  } finally {
    await task.destroy();
  }
}
