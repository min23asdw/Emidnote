/** Limits for a file the user picked: its content is untrusted input. */
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_ROWS = 50_000;
export const MAX_COLUMNS = 200;
export const MAX_CELL_CHARS = 1000;

export type SheetErrorCode = 'TOO_LARGE' | 'TOO_MANY_ROWS' | 'UNREADABLE' | 'EMPTY' | 'UNSUPPORTED';

export class SheetError extends Error {
  constructor(readonly code: SheetErrorCode) {
    super(`spreadsheet import: ${code}`);
    this.name = 'SheetError';
  }
}
