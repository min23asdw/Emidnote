import { MAX_FILE_BYTES, SheetError } from './limits';
import { readCsv } from './readCsv';
import { readXlsx } from './readXlsx';
import type { LoadedFile } from './types';

/** The part of a File this needs, so tests can pass plain objects. */
export interface FileLike {
  name: string;
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

const XLSX_RE = /\.xlsx$/i;
const CSV_RE = /\.(csv|tsv|txt)$/i;

/** Read the picked .xlsx or .csv. The size is checked before the bytes are read; a sheet with no cells is dropped. */
export async function loadSpreadsheet(file: FileLike): Promise<LoadedFile> {
  if (file.size > MAX_FILE_BYTES) throw new SheetError('TOO_LARGE');
  const isXlsx = XLSX_RE.test(file.name);
  if (!isXlsx && !CSV_RE.test(file.name)) throw new SheetError('UNSUPPORTED');
  const buffer = await file.arrayBuffer();
  if (buffer.byteLength > MAX_FILE_BYTES) throw new SheetError('TOO_LARGE');
  const sheets = isXlsx
    ? await readXlsx(buffer)
    : [{ name: file.name, rows: readCsv(new Uint8Array(buffer)) as LoadedFile['sheets'][number]['rows'] }];
  const filled = sheets.filter((s) => s.rows.some((r) => r.some((c) => c !== null)));
  if (filled.length === 0) throw new SheetError('EMPTY');
  return { fileName: file.name, fileSize: file.size, kind: isXlsx ? 'xlsx' : 'csv', sheets: filled };
}

/** The sheet to open first: the app's own export keeps its trades on "Transactions", other files on their first sheet. */
export const defaultSheetIndex = (sheets: LoadedFile['sheets']): number =>
  Math.max(
    0,
    sheets.findIndex((s) => s.name === 'Transactions'),
  );
