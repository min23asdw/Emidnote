import Decimal from 'decimal.js';
import type { ISODate, OptionInfo, TxType } from '@/domain/types';
import { derived, parseOccSymbol } from '@/parsers/dime/rows';
import type { ParsedTransaction } from '@/parsers/types';
import { validateParse } from '@/parsers/validate';
import { buildMoney } from './money';
import { detectDateFormat, parseDate } from './parseDate';
import { cellText, detectDecimal, parseNumber } from './parseNumber';
import { sideKey } from './sides';
import type {
  Cell,
  DateFormat,
  DecimalMark,
  FieldId,
  FormatSettings,
  Grid,
  Mapping,
  RowReason,
  SideMap,
} from './types';

/** The format with every "auto" settled, from the data. */
export interface ResolvedFormat {
  date: Exclude<DateFormat, 'auto'>;
  decimal: Exclude<DecimalMark, 'auto'>;
  sideMap: SideMap;
}

/** A row without the ids that belong to the stored document. */
export type DraftTx = Omit<ParsedTransaction, 'id' | 'dedupeKey'>;

const SUMMARY_FIELDS = ['tradeDate', 'symbol', 'side', 'units', 'price'] as const;
/** The row's key cells as written in the file, shown in the preview table. */
export type RowSummary = Readonly<Record<(typeof SUMMARY_FIELDS)[number], string>>;

export type RowOutcome =
  | { ok: true; rowNo: number; summary: RowSummary; tx: DraftTx }
  | { ok: false; rowNo: number; summary: RowSummary; reasons: RowReason[] };

const NUMBER_FIELDS: readonly FieldId[] = [
  'units',
  'price',
  'fee',
  'wht',
  'net',
  'gross',
  'thbAmount',
  'feeThb',
  'whtThb',
  'netThb',
  'fxRate',
];
const OPTIONAL_NUMBERS = ['fee', 'wht', 'net', 'gross', 'thbAmount', 'feeThb', 'whtThb', 'netThb', 'fxRate'] as const;
const SAMPLE = 300;

const columnCells = (rows: Grid, col: number | undefined): Cell[] =>
  col === undefined ? [] : rows.slice(0, SAMPLE).map((r) => r[col] ?? null);

/** What the date column looks like: a known order, or ambiguous (the user is asked). */
export const detectedDate = (rows: Grid, mapping: Mapping) =>
  detectDateFormat([...columnCells(rows, mapping.tradeDate), ...columnCells(rows, mapping.settlementDate)]);

/** Settle "auto" from the data; an ambiguous date order falls back to day-first (Thai habit) until the user picks. */
export function resolveFormat(settings: FormatSettings, rows: Grid, mapping: Mapping): ResolvedFormat {
  const detected = detectedDate(rows, mapping);
  const date =
    settings.dateFormat !== 'auto' ? settings.dateFormat : detected.kind === 'known' ? detected.format : 'DMY';
  const texts = NUMBER_FIELDS.flatMap((f) => columnCells(rows, mapping[f]))
    .filter((c): c is string => typeof c === 'string')
    .map((c) => c.trim());
  const decimal = settings.decimal !== 'auto' ? settings.decimal : detectDecimal(texts);
  return { date, decimal, sideMap: settings.sideMap };
}

const MARKET_WORDS: Record<string, 'TH' | 'OFFSHORE'> = {
  th: 'TH',
  thai: 'TH',
  thailand: 'TH',
  set: 'TH',
  mai: 'TH',
  ไทย: 'TH',
  หุ้นไทย: 'TH',
  offshore: 'OFFSHORE',
  us: 'OFFSHORE',
  usa: 'OFFSHORE',
  global: 'OFFSHORE',
  foreign: 'OFFSHORE',
  intl: 'OFFSHORE',
  ต่างประเทศ: 'OFFSHORE',
  หุ้นต่างประเทศ: 'OFFSHORE',
  หุ้นสหรัฐ: 'OFFSHORE',
};

const BANGKOK_MICS = new Set(['XBKK', 'XBKF']);

/** Market from its column, else from the exchange MIC, else from the currency (THB is Thai). */
export function deriveMarket(text: string, mic: string | undefined, currency: string): 'TH' | 'OFFSHORE' | undefined {
  if (text) return MARKET_WORDS[text.toLowerCase()];
  if (mic) return BANGKOK_MICS.has(mic) ? 'TH' : 'OFFSHORE';
  return currency === 'THB' ? 'TH' : 'OFFSHORE';
}

class Collector {
  readonly reasons: RowReason[] = [];
  constructor(
    private readonly row: readonly Cell[],
    private readonly mapping: Mapping,
    private readonly fmt: ResolvedFormat,
  ) {}
  raw(f: FieldId): Cell {
    const i = this.mapping[f];
    return i === undefined ? null : (this.row[i] ?? null);
  }
  text(f: FieldId): string {
    return cellText(this.raw(f)).trim();
  }
  fail(code: string, detail?: string): undefined {
    this.reasons.push({ code, ...(detail ? { detail } : {}) });
    return undefined;
  }
  date(f: FieldId, required: boolean): ISODate | undefined {
    const r = parseDate(this.raw(f), this.fmt.date);
    if (r.kind === 'ok') return r.iso;
    if (r.kind === 'invalid') return this.fail('badDate', `${f}: ${this.text(f)}`);
    return required ? this.fail('missing', f) : undefined;
  }
  num(f: FieldId, required: boolean): Decimal | undefined {
    const r = parseNumber(this.raw(f), this.fmt.decimal);
    if (r.kind === 'ok') return r.value;
    if (r.kind === 'invalid') return this.fail('badNumber', `${f}: ${this.text(f)}`);
    return required ? this.fail('missing', f) : undefined;
  }
}

const summaryOf = (c: Collector): RowSummary =>
  Object.fromEntries(SUMMARY_FIELDS.map((f) => [f, c.text(f)])) as RowSummary;

function readSide(c: Collector, map: SideMap): TxType | undefined {
  const raw = c.text('side');
  if (!raw) return c.fail('missing', 'side');
  const choice = map[sideKey(raw)];
  if (!choice) return c.fail('sideUnassigned', raw);
  if (choice === 'SKIP') return c.fail('sideSkipped', raw);
  return choice;
}

function readOption(symbol: string, instrumentText: string): { instrument: 'STOCK' | 'OPTION'; option?: OptionInfo } {
  const option = /option|ออปชัน|ออปชั่น/i.test(instrumentText) ? parseOccSymbol(symbol) : undefined;
  return option ? { instrument: 'OPTION', option } : { instrument: 'STOCK' };
}

type Optionals = Record<(typeof OPTIONAL_NUMBERS)[number], Decimal | undefined>;

/** One data row becomes a draft transaction, or every reason it cannot be one. */
export function normalizeRow(row: readonly Cell[], rowNo: number, mapping: Mapping, fmt: ResolvedFormat): RowOutcome {
  const c = new Collector(row, mapping, fmt);
  const tradeDate = c.date('tradeDate', true);
  const symbol = c.text('symbol').toUpperCase();
  if (!symbol) c.fail('missing', 'symbol');
  const type = readSide(c, fmt.sideMap);
  const units = c.num('units', true)?.abs();
  if (units?.isZero()) c.fail('zeroUnits');
  const price = c.num('price', true);
  if (price?.isNeg()) c.fail('negativePrice');
  const currency = c.text('currency').toUpperCase();
  if (!currency) c.fail('missing', 'currency');
  else if (!/^[A-Z]{3}$/.test(currency)) c.fail('badCurrency', currency);
  const settlementDate = c.date('settlementDate', false);
  const mic = c.text('exchangeMic').toUpperCase();
  if (mic && !/^[A-Z0-9]{3,4}$/.test(mic)) c.fail('badMic', mic);
  const market = deriveMarket(c.text('market'), mic || undefined, currency);
  if (!market) c.fail('badMarket', c.text('market'));
  const o = Object.fromEntries(OPTIONAL_NUMBERS.map((f) => [f, c.num(f, false)])) as Optionals;
  const summary = summaryOf(c);
  if (c.reasons.length > 0 || !tradeDate || !type || !units || !price || !market) {
    return { ok: false, rowNo, summary, reasons: c.reasons };
  }

  const money = buildMoney(
    {
      gross: o.gross?.abs() ?? units.times(price),
      fee: o.fee?.abs() ?? new Decimal(0),
      wht: o.wht?.abs() ?? new Decimal(0),
      ...(o.net ? { net: o.net.abs() } : {}),
      ...(o.thbAmount ? { grossThb: o.thbAmount.abs() } : {}),
      ...(o.feeThb ? { feeThb: o.feeThb.abs() } : {}),
      ...(o.whtThb ? { whtThb: o.whtThb.abs() } : {}),
      ...(o.netThb ? { netThb: o.netThb.abs() } : {}),
      ...(o.fxRate ? { fxRate: o.fxRate } : {}),
    },
    type,
    currency,
  );
  const settle = settlementDate ?? tradeDate;
  const orderId = c.text('orderId');
  const { gross, feeInclVat, withholdingTax, total, thbMissing } = money;
  const unitsStr = units.toFixed();
  const keys = derived({ orderId, settlementDate: settle, type, symbol, units: unitsStr, gross, market });
  const tx: DraftTx = {
    tradeKey: keys.tradeKey,
    orderId,
    market,
    ...readOption(symbol, c.text('instrument')),
    tradeDate,
    settlementDate: settle,
    type,
    symbol,
    ...(mic ? { exchangeMic: mic } : {}),
    units: unitsStr,
    unitPrice: price.toFixed(),
    effectivePrice: keys.effectivePrice,
    currency,
    gross,
    feeInclVat,
    withholdingTax,
    total,
    ...(keys.impliedFx ? { impliedFx: keys.impliedFx } : {}),
    rowWarnings: thbMissing ? ['no THB amount in the file'] : [],
  };
  return ledgerCheck(tx, rowNo, summary);
}

/** The ledger's own row checks (V2: total = gross +/- fee +/- WHT): an ERROR makes the row invalid, as in a parsed note. */
function ledgerCheck(tx: DraftTx, rowNo: number, summary: RowSummary): RowOutcome {
  const issues = validateParse({
    docType: 'UNKNOWN',
    parserId: '',
    parserVersion: 0,
    pageCount: 0,
    header: {},
    rows: [{ ...tx, id: 'x', dedupeKey: 'x' }],
    issues: [],
  }).filter((i) => i.level === 'ERROR');
  if (issues.length === 0) return { ok: true, rowNo, summary, tx };
  return { ok: false, rowNo, summary, reasons: issues.map((i) => ({ code: 'ledgerCheck', detail: i.rule })) };
}

/** Every data row; rows whose cells are all empty are skipped. `firstRowNo` is the sheet row number of rows[0]. */
export function normalizeRows(rows: Grid, firstRowNo: number, mapping: Mapping, fmt: ResolvedFormat): RowOutcome[] {
  const out: RowOutcome[] = [];
  rows.forEach((row, i) => {
    if (row.every((c) => c === null || c === '')) return;
    out.push(normalizeRow(row, firstRowNo + i, mapping, fmt));
  });
  return out;
}
