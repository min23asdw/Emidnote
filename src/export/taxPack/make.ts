import type { TaxPack } from './types';
import { packT } from './i18n';
import { XLSX_TYPE } from '../xlsxType';

/**
 * Turns a built pack into a file, in the tax worker. pdfmake (~1 MB) and the Sarabun fonts load only here, on the
 * first download, so the Tax page never pays for them.
 */

export type PackFormat = 'pdf' | 'xlsx';

export interface PackFile {
  data: ArrayBuffer;
  name: string;
  type: string;
}

const base64Of = (dataUrl: string): string => dataUrl.slice(dataUrl.indexOf(',') + 1);

async function pdfFile(pack: TaxPack): Promise<ArrayBuffer> {
  const [{ default: pdfmake }, { taxPackDocument }, { renderPdf }, regular, bold] = await Promise.all([
    import('pdfmake/build/pdfmake'),
    import('./pdf'),
    import('./pdfRender'),
    // Inlined as data: URLs into the chunk: connect-src 'none' (spec §9.1) rules out fetching a font file.
    import('@/assets/fonts/Sarabun-Regular.ttf?inline'),
    import('@/assets/fonts/Sarabun-Bold.ttf?inline'),
  ]);
  const t = await packT();
  return renderPdf(pdfmake as unknown as Parameters<typeof renderPdf>[0], taxPackDocument(pack, t), {
    regular: base64Of(regular.default),
    bold: base64Of(bold.default),
  });
}

async function xlsxFile(pack: TaxPack): Promise<ArrayBuffer> {
  const { buildTaxPackWorkbook } = await import('./xlsx');
  return buildTaxPackWorkbook(pack, await packT());
}

/** `EmidNote_TaxPack_{พ.ศ.}.pdf/.xlsx` (spec §7.6). */
export const packFileName = (year: number, format: PackFormat): string => `EmidNote_TaxPack_${year + 543}.${format}`;

export async function makePackFile(pack: TaxPack, format: PackFormat): Promise<PackFile> {
  const data = format === 'pdf' ? await pdfFile(pack) : await xlsxFile(pack);
  return {
    data,
    name: packFileName(pack.meta.year, format),
    type: format === 'pdf' ? 'application/pdf' : XLSX_TYPE,
  };
}
