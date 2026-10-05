import { hashString } from '@/lib/hash';
import type { CashMoveKind, CashMovement, Dividend } from '@/domain/tax/types';
import { parseCsv } from './parse';
import { detectDayOrder, headerKey, readAmount, readBool, readDate, type Cell, type CellError } from './values';

/**
 * M9 (spec §4.8, §13): the user's own records as CSV, for what no Dime e-mail carries: the Dime! FCD statement
 * (exchanges and transfers) and dividends with their real withholding. One template per record type; the header row
 * says which one a file is. Pure: the store decides what is new and writes it.
 */

export type CsvKind = 'movements' | 'dividends';

export const MOVEMENT_COLUMNS = [
  'date',
  'kind',
  'amount_usd',
  'amount_thb',
  'fx',
  'to_thailand',
  'ref',
  'note',
] as const;
export const DIVIDEND_COLUMNS = ['pay_date', 'symbol', 'gross_usd', 'wht_usd', 'fx', 'note'] as const;

export const MOVE_KINDS: readonly CashMoveKind[] = [
  'THB_TO_USD',
  'USD_TO_THB',
  'DEPOSIT_USD',
  'WITHDRAW_USD',
  'INTEREST',
  'DEPOSIT_THB',
  'WITHDRAW_THB',
];

/** `check`: the record fails a rule of the store (range, a required pair such as a remittance's rate, wht ≤ gross). */
export type RowErrorCode = CellError | 'required' | 'kind' | 'symbol' | 'tooLong' | 'check';

export interface RowError {
  /** The template column, e.g. `amount_usd`. */
  column: string;
  code: RowErrorCode;
}

export interface CsvRecord<T> {
  /** Line in the file, as a spreadsheet numbers it. */
  line: number;
  /** Present when every cell could be read; the store still runs its own checks on it. */
  record?: T;
  errors: RowError[];
}

export type FileProblem = 'empty' | 'unknownHeader' | 'mixedDayOrder';

/** The rows of one file, by template. */
export type CsvRows =
  { kind: 'movements'; rows: CsvRecord<CashMovement>[] } | { kind: 'dividends'; rows: CsvRecord<Dividend>[] };

export type CsvRead =
  | { ok: false; problem: FileProblem; missing?: string[] }
  | (CsvRows & {
      ok: true;
      /** Slash dates with no day above 12: read day-first (the Thai default), and the preview says so. */
      dayOrderAssumed: boolean;
    });

/** Extra spellings of a kind (normalised like headers), e.g. the labels the app shows in either language. */
export type KindAliases = Partial<Record<CashMoveKind, readonly string[]>>;

const isComment = (cells: readonly string[]) => cells[0]?.trim().startsWith('#') ?? false;

function columnsOf(header: readonly string[]): Map<string, number> {
  const at = new Map<string, number>();
  header.forEach((h, i) => {
    const k = headerKey(h);
    if (k && !at.has(k)) at.set(k, i);
  });
  return at;
}

function kindReader(aliases: KindAliases): (raw: string) => CashMoveKind | null {
  const map = new Map<string, CashMoveKind>();
  for (const k of MOVE_KINDS) {
    map.set(headerKey(k), k);
    for (const a of aliases[k] ?? []) map.set(headerKey(a), k);
  }
  return (raw) => map.get(headerKey(raw)) ?? null;
}

/** Reads a template file. Comment lines (first cell starting with `#`) and blank lines are skipped. */
export function readCashCsv(text: string, aliases: KindAliases = {}): CsvRead {
  const [head, ...body] = parseCsv(text).filter((r) => !isComment(r.cells));
  if (!head) return { ok: false, problem: 'empty' };
  const at = columnsOf(head.cells);
  const has = (cols: readonly string[]) => cols.filter((c) => !at.has(headerKey(c)));
  const kind: CsvKind | null = at.has('kind') ? 'movements' : at.has('symbol') ? 'dividends' : null;
  const required =
    kind === 'movements' ? ['date', 'kind'] : kind === 'dividends' ? ['pay_date', 'symbol', 'gross_usd'] : [];
  const missing = kind ? has(required) : [];
  if (!kind || missing.length) return { ok: false, problem: 'unknownHeader', ...(missing.length ? { missing } : {}) };

  const get = (cells: readonly string[], col: string) => {
    const i = at.get(headerKey(col));
    return i === undefined ? '' : (cells[i] ?? '').trim();
  };
  const dateCol = kind === 'movements' ? 'date' : 'pay_date';
  const order = detectDayOrder(body.map((r) => get(r.cells, dateCol)));
  if (!order) return { ok: false, problem: 'mixedDayOrder' };

  const dayOrderAssumed = order.assumed;
  if (kind === 'movements') {
    const readKind = kindReader(aliases);
    const rows = body.map((r) => movementRow(r.line, (c) => get(r.cells, c), order.order, readKind));
    return { ok: true, kind, rows: withIds(rows, 'csv', movementIdentity), dayOrderAssumed };
  }
  const rows = body.map((r) => dividendRow(r.line, (c) => get(r.cells, c), order.order));
  return { ok: true, kind, rows: withIds(rows, 'csvdiv', dividendIdentity), dayOrderAssumed };
}

type Getter = (column: string) => string;

/** Collects cell errors while reading a row. */
function cellReader(errors: RowError[]) {
  return <T>(column: string, cell: Cell<T>): T | undefined => {
    if (cell.ok) return cell.value;
    errors.push({ column, code: cell.error });
    return undefined;
  };
}

const MAX_TEXT = { ref: 200, note: 500 } as const;

function text(errors: RowError[], column: keyof typeof MAX_TEXT, value: string): string | undefined {
  if (value.length > MAX_TEXT[column]) errors.push({ column, code: 'tooLong' });
  return value || undefined;
}

function movementRow(
  line: number,
  get: Getter,
  order: 'DMY' | 'MDY',
  readKind: (raw: string) => CashMoveKind | null,
): CsvRecord<CashMovement> {
  const errors: RowError[] = [];
  const cell = cellReader(errors);
  const date = get('date') ? cell('date', readDate(get('date'), order)) : undefined;
  if (!get('date')) errors.push({ column: 'date', code: 'required' });
  const kind = readKind(get('kind'));
  if (!kind) errors.push({ column: 'kind', code: get('kind') ? 'kind' : 'required' });
  const usd = cell('amount_usd', readAmount(get('amount_usd')));
  const thb = cell('amount_thb', readAmount(get('amount_thb')));
  const fx = cell('fx', readAmount(get('fx')));
  const home = cell('to_thailand', readBool(get('to_thailand')));
  const ref = text(errors, 'ref', get('ref'));
  const note = text(errors, 'note', get('note'));
  if (errors.length || !date || !kind) return { line, errors };
  const thbOnly = kind === 'DEPOSIT_THB' || kind === 'WITHDRAW_THB';
  return {
    line,
    errors,
    record: {
      id: '',
      date,
      kind,
      ...(usd && !thbOnly ? { amountUSD: usd } : {}),
      ...(thb ? { amountTHB: thb } : {}),
      ...(fx && !thbOnly ? { fx } : {}),
      // A USD→THB lands in Thailand unless the row says otherwise: the conservative reading for tax.
      isRemittanceToThailand: kind === 'USD_TO_THB' && home !== false,
      source: 'CSV_IMPORT',
      ...(ref ? { evidenceRef: ref } : {}),
      ...(note ? { note } : {}),
    },
  };
}

function dividendRow(line: number, get: Getter, order: 'DMY' | 'MDY'): CsvRecord<Dividend> {
  const errors: RowError[] = [];
  const cell = cellReader(errors);
  const payDate = get('pay_date') ? cell('pay_date', readDate(get('pay_date'), order)) : undefined;
  if (!get('pay_date')) errors.push({ column: 'pay_date', code: 'required' });
  const symbol = get('symbol').toUpperCase();
  if (!symbol) errors.push({ column: 'symbol', code: 'required' });
  else if (symbol.length > 24 || /\s/.test(symbol)) errors.push({ column: 'symbol', code: 'symbol' });
  const gross = cell('gross_usd', readAmount(get('gross_usd')));
  if (gross === null) errors.push({ column: 'gross_usd', code: 'required' });
  const wht = cell('wht_usd', readAmount(get('wht_usd')));
  const fx = cell('fx', readAmount(get('fx')));
  const note = text(errors, 'note', get('note'));
  if (errors.length || !payDate || !gross) return { line, errors };
  return {
    line,
    errors,
    record: {
      id: '',
      symbol,
      payDate,
      grossUSD: gross,
      whtUSD: wht ?? '0',
      // Recomputed by the store; kept here so a record is complete.
      whtRate: '0',
      netUSD: '0',
      ...(fx ? { fxAtPay: fx } : {}),
      ...(note ? { note } : {}),
      source: 'CSV_IMPORT',
    },
  };
}

const quote = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/**
 * A template: the header, then help and example lines as comments (`# …`), which the reader skips. An example
 * becomes a real row by deleting its `#`. UTF-8 BOM and CRLF, so Excel opens Thai text correctly (spec §8).
 */
export function templateCsv(kind: CsvKind, help: readonly string[], examples: readonly (readonly string[])[]): string {
  const header = kind === 'movements' ? MOVEMENT_COLUMNS : DIVIDEND_COLUMNS;
  const lines = [
    header.join(','),
    ...help.map((h) => quote(`# ${h}`)),
    ...examples.map(([first, ...rest]) => [quote(`#${first}`), ...rest.map(quote)].join(',')),
  ];
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

const movementIdentity = (m: CashMovement) =>
  [m.date, m.kind, m.amountUSD, m.amountTHB, m.fx, m.isRemittanceToThailand, m.evidenceRef].join('|');
const dividendIdentity = (d: Dividend) => [d.payDate, d.symbol, d.grossUSD, d.whtUSD, d.fxAtPay].join('|');

/**
 * Ids from the row's content plus its occurrence in the file: importing the same file again gives the same ids (so
 * nothing is added twice), while two genuinely equal transfers on one day stay two rows.
 */
function withIds<T extends { id: string }>(
  rows: CsvRecord<T>[],
  prefix: string,
  identity: (r: T) => string,
): CsvRecord<T>[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    if (!r.record) return r;
    const key = identity(r.record);
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return { ...r, record: { ...r.record, id: `${prefix}_${hashString(key)}_${n}` } };
  });
}
