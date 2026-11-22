/** A saved column mapping and format for the personal spreadsheet import (schema v4). */
export interface ImportTemplate {
  id: string;
  name: string;
  /** The header texts the template was made for; a file with the same set picks it automatically. */
  headers: string[];
  /** Field id → zero-based column index. */
  mapping: Record<string, number>;
  dateFormat: 'auto' | 'DMY' | 'MDY' | 'YMD';
  decimal: 'auto' | '.' | ',';
  /** Side word (lower-case key) → transaction type, or SKIP. */
  sideMap: Record<string, string>;
  createdAt: string;
}

/** Parser id of documents made by the spreadsheet import; their trades are marked as not backed by a broker document. */
export const SPREADSHEET_PARSER_ID = 'spreadsheet-v1';
