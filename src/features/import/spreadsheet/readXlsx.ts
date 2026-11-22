import type ExcelJS from 'exceljs';
import { MAX_COLUMNS, MAX_ROWS, SheetError } from './limits';
import { sanitizeText } from './sanitize';
import type { Cell, SheetData } from './types';

/** A cell value from exceljs as plain data. Formulas keep the result Excel stored; nothing is ever evaluated. */
function plainValue(v: ExcelJS.CellValue): Cell {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'string') return sanitizeText(v) || null;
  if ('richText' in v) return sanitizeText(v.richText.map((r) => r.text).join('')) || null;
  if ('error' in v) return null;
  if ('result' in v) return v.result === undefined ? null : plainValue(v.result as ExcelJS.CellValue);
  if ('text' in v) return plainValue(v.text as ExcelJS.CellValue);
  return null;
}

function sheetRows(ws: ExcelJS.Worksheet): Cell[][] {
  const out: Cell[][] = [];
  const cols = Math.min(ws.columnCount, MAX_COLUMNS);
  if (ws.columnCount > MAX_COLUMNS) throw new SheetError('UNREADABLE');
  ws.eachRow({ includeEmpty: true }, (row) => {
    if (out.length > MAX_ROWS) throw new SheetError('TOO_MANY_ROWS');
    const cells: Cell[] = [];
    for (let c = 1; c <= cols; c++) cells.push(plainValue(row.getCell(c).value));
    out.push(cells);
  });
  return out;
}

/** Every sheet of an .xlsx workbook as a grid. exceljs is loaded here, not at startup (it is large). */
export async function readXlsx(buffer: ArrayBuffer): Promise<SheetData[]> {
  const { default: Excel } = await import('exceljs');
  const wb = new Excel.Workbook();
  try {
    await wb.xlsx.load(buffer);
  } catch {
    throw new SheetError('UNREADABLE');
  }
  return wb.worksheets.map((ws) => ({ name: ws.name, rows: sheetRows(ws) }));
}
