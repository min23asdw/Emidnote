import type { TDocumentDefinitions } from 'pdfmake/interfaces';
import { FONT } from './pdf';

/**
 * Renders a pdfmake document with the embedded Sarabun font. The pdfmake instance is passed in: the worker uses the
 * browser build, the unit tests the Node build, and both run this same code.
 */

/** The parts of pdfmake 0.3 used here (its published types describe 0.2). */
export interface PdfMakeLike {
  virtualfs: { writeFileSync(name: string, data: string, encoding: string): void };
  setFonts(fonts: Record<string, Record<'normal' | 'bold' | 'italics' | 'bolditalics', string>>): void;
  setUrlAccessPolicy(allow: (url: string) => boolean): void;
  createPdf(doc: TDocumentDefinitions): { getBuffer(): Promise<Uint8Array> };
}

/** Base64 TTF files (no data: prefix). */
export interface PackFonts {
  regular: string;
  bold: string;
}

const REGULAR = 'Sarabun-Regular.ttf';
const BOLD = 'Sarabun-Bold.ttf';

export async function renderPdf(
  pdfmake: PdfMakeLike,
  doc: TDocumentDefinitions,
  fonts: PackFonts,
): Promise<ArrayBuffer> {
  pdfmake.virtualfs.writeFileSync(REGULAR, fonts.regular, 'base64');
  pdfmake.virtualfs.writeFileSync(BOLD, fonts.bold, 'base64');
  // Italic falls back to upright: Thai has no italic convention, and two fonts keep the file small.
  pdfmake.setFonts({ [FONT]: { normal: REGULAR, bold: BOLD, italics: REGULAR, bolditalics: BOLD } });
  // Zero egress (spec §9.1): the document has no remote images or fonts, and none may be fetched.
  pdfmake.setUrlAccessPolicy(() => false);
  const out = await pdfmake.createPdf(doc).getBuffer();
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
}
