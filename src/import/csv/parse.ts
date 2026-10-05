/**
 * A small RFC 4180 reader for the M9 templates. Spreadsheet apps save CSV differently: Excel adds a BOM, may use `;`
 * where the decimal mark is a comma, quotes cells that hold commas or line breaks, and ends lines with CRLF.
 */

export interface CsvRow {
  /** 1-based line number of the row's first line, as a spreadsheet shows it. */
  line: number;
  cells: string[];
}

const DELIMITERS = [',', ';', '\t'] as const;

/** The delimiter that splits the first non-empty, non-comment line (the header) into the most cells (outside quotes). */
export function detectDelimiter(text: string): string {
  const isComment = (l: string) => /^\s*"?#/.test(l);
  const first = text.split(/\r\n|\n|\r/).find((l) => l.trim() !== '' && !isComment(l)) ?? '';
  let best: string = ',';
  let bestCount = 0;
  for (const d of DELIMITERS) {
    let count = 0;
    let quoted = false;
    for (const ch of first) {
      if (ch === '"') quoted = !quoted;
      else if (ch === d && !quoted) count++;
    }
    if (count > bestCount) {
      best = d;
      bestCount = count;
    }
  }
  return best;
}

/** Rows of cells. Blank lines are dropped; a quote inside a quoted cell is written twice (`""`). */
const BOM = /^\uFEFF/;

export function parseCsv(input: string, delimiter = detectDelimiter(input.replace(BOM, ''))): CsvRow[] {
  const text = input.replace(BOM, '');
  const rows: CsvRow[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let rowLine = 1;

  const endRow = () => {
    cells.push(cell);
    if (cells.some((c) => c.trim() !== '')) rows.push({ line: rowLine, cells });
    cells = [];
    cell = '';
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else {
        if (ch === '\n' || (ch === '\r' && text[i + 1] !== '\n')) line++;
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && cell.trim() === '') {
      quoted = true;
      cell = '';
    } else if (ch === delimiter) {
      cells.push(cell);
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRow();
      line++;
      rowLine = line;
    } else cell += ch;
  }
  endRow();
  return rows;
}
