import { MAX_COLUMNS, MAX_ROWS, SheetError } from './limits';
import { sanitizeText } from './sanitize';
import type { Cell } from './types';

const DELIMITERS = [',', ';', '\t'] as const;
export type Delimiter = (typeof DELIMITERS)[number];

/**
 * Bytes to text: UTF-8 (a BOM is dropped); when that produces replacement characters the file is Thai TIS-620 (what
 * older Excel "CSV" exports use on Thai Windows), read as windows-874.
 */
export function decodeCsv(bytes: Uint8Array): string {
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  const text = utf8.charCodeAt(0) === 0xfeff ? utf8.slice(1) : utf8;
  if (!text.includes('�')) return text;
  try {
    return new TextDecoder('windows-874').decode(bytes);
  } catch {
    return text;
  }
}

/** Number of fields on each of the first lines, counting only delimiters outside quotes. */
function fieldCounts(text: string, d: Delimiter, maxLines: number): number[] {
  const counts: number[] = [];
  let inQuotes = false;
  let n = 1;
  let any = false;
  for (let i = 0; i < text.length && counts.length < maxLines; i++) {
    const c = text[i]!;
    if (c === '"') inQuotes = !inQuotes;
    else if (!inQuotes && c === d) n++;
    else if (!inQuotes && (c === '\n' || c === '\r')) {
      if (c === '\r' && text[i + 1] === '\n') i++;
      if (any) counts.push(n);
      n = 1;
      any = false;
      continue;
    }
    if (c !== '\n' && c !== '\r') any = true;
  }
  if (any && counts.length < maxLines) counts.push(n);
  return counts;
}

/** `,` `;` or tab: the one that splits the first lines into the same number (more than one) of fields. */
export function detectDelimiter(text: string): Delimiter {
  let best: Delimiter = ',';
  let bestScore = 0;
  for (const d of DELIMITERS) {
    const counts = fieldCounts(text, d, 20);
    if (counts.length === 0 || counts[0]! < 2) continue;
    const consistent = counts.filter((c) => c === counts[0]).length / counts.length;
    const score = consistent * counts[0]!;
    if (score > bestScore) {
      best = d;
      bestScore = score;
    }
  }
  return best;
}

/** RFC 4180: quoted fields, doubled quotes, delimiters and line breaks inside quotes; CRLF, LF or CR between records. */
export function parseCsv(text: string, delimiter: Delimiter = detectDelimiter(text)): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let quoted = false;
  const endField = () => {
    row.push(field);
    if (row.length > MAX_COLUMNS) throw new SheetError('UNREADABLE');
    field = '';
    quoted = false;
  };
  const endRow = () => {
    endField();
    // A blank line is not a record.
    if (!(row.length === 1 && row[0] === '' && !quoted)) rows.push(row);
    if (rows.length > MAX_ROWS + 1) throw new SheetError('TOO_MANY_ROWS');
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (inQuotes) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else inQuotes = false;
    } else if (c === '"' && field === '') {
      inQuotes = true;
      quoted = true;
    } else if (c === delimiter) endField();
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else field += c;
  }
  if (field !== '' || row.length > 0 || quoted) endRow();
  return rows;
}

/** A CSV file as a grid of cleaned text cells (empty text becomes null). */
export function readCsv(bytes: Uint8Array): Cell[][] {
  return parseCsv(decodeCsv(bytes)).map((r) => r.map((c) => (c === '' ? null : sanitizeText(c) || null)));
}
