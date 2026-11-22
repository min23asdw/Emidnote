import type { TxType } from '@/domain/types';

/** One cell as a reader hands it over: text, a number, a real date or nothing. Formulas are never evaluated. */
export type Cell = string | number | boolean | Date | null;
export type Grid = readonly (readonly Cell[])[];

export interface SheetData {
  name: string;
  rows: Grid;
}

export interface LoadedFile {
  fileName: string;
  fileSize: number;
  kind: 'xlsx' | 'csv';
  sheets: readonly SheetData[];
}

/** The fields a column can be mapped to. The first six are required. */
export const REQUIRED_FIELDS = ['tradeDate', 'symbol', 'side', 'units', 'price', 'currency'] as const;
export const OPTIONAL_FIELDS = [
  'fee',
  'wht',
  'net',
  'gross',
  'thbAmount',
  'feeThb',
  'whtThb',
  'netThb',
  'fxRate',
  'market',
  'exchangeMic',
  'orderId',
  'settlementDate',
  'instrument',
] as const;
export const FIELD_IDS = [...REQUIRED_FIELDS, ...OPTIONAL_FIELDS] as const;
export type FieldId = (typeof FIELD_IDS)[number];

export const isRequiredField = (f: FieldId): boolean => (REQUIRED_FIELDS as readonly string[]).includes(f);

/** Field → index of the source column. A field can be mapped to one column only. */
export type Mapping = Partial<Record<FieldId, number>>;

export type DateFormat = 'auto' | 'DMY' | 'MDY' | 'YMD';
export type DecimalMark = 'auto' | '.' | ',';
/** What a side word means: a transaction type, or SKIP to leave the row out (e.g. dividends). */
export type SideChoice = Exclude<TxType, 'DIV' | 'WHT'> | 'SKIP';
/** Normalised side word (see `sideKey`) → what it means. */
export type SideMap = Record<string, SideChoice>;

export interface FormatSettings {
  dateFormat: DateFormat;
  decimal: DecimalMark;
  sideMap: SideMap;
}

export const SIDE_CHOICES: readonly SideChoice[] = ['BUY', 'SEL', 'REW', 'EXC', 'EXP', 'SPLIT', 'ADJ', 'SKIP'];

/** Why a row cannot be imported; the UI turns the code into text. */
export interface RowReason {
  code: string;
  /** The field or value involved, shown next to the reason. */
  detail?: string;
}

export { SPREADSHEET_PARSER_ID } from '@/domain/importTemplate';
