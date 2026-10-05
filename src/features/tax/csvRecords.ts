import Decimal from 'decimal.js';
import type { EmidDB } from '@/db/dexie';
import type { CashMovement, Dividend } from '@/domain/tax/types';
import type { CsvRecord, CsvRows, RowError } from '@/import/csv/cashCsv';
import {
  dividendProblems,
  dividendRecord,
  movementProblems,
  movementRecord,
  readTaxSettings,
  TAX_SETTINGS_KEY,
} from './taxStore';

/**
 * M9: what a CSV file would add, and the write itself. A row is
 * - `new`: written on import;
 * - `exists`: this exact row was imported before (same id), skipped;
 * - `similar`: a movement or dividend with the same date, type and amounts is already recorded (by hand, or an
 *   earlier import of an edited file). Skipped unless the user asks for it, because counting a transfer twice
 *   would double its tax;
 * - `error`: a cell can't be read or the record fails the same checks as the form.
 */

export type RowStatus = 'new' | 'exists' | 'similar' | 'error';

export interface PreviewRow<T> {
  line: number;
  status: RowStatus;
  record?: T;
  /** Cell errors by template column, then store checks by field (`amountUSD`, `fx` …). */
  errors: RowError[];
}

export type CsvPreview =
  { kind: 'movements'; rows: PreviewRow<CashMovement>[] } | { kind: 'dividends'; rows: PreviewRow<Dividend>[] };

/** Store field → template column, so an error points at the column the user typed in. */
const COLUMN_OF: Record<string, string> = {
  date: 'date',
  kind: 'kind',
  amountUSD: 'amount_usd',
  amountTHB: 'amount_thb',
  fx: 'fx',
  evidenceRef: 'ref',
  note: 'note',
  payDate: 'pay_date',
  symbol: 'symbol',
  grossUSD: 'gross_usd',
  whtUSD: 'wht_usd',
  fxAtPay: 'fx',
};

/** Cells were already read, so what's left is a rule of the record (range, a required pair, wht ≤ gross). */
const storeErrors = (fields: string[]): RowError[] => fields.map((f) => ({ column: COLUMN_OF[f] ?? f, code: 'check' }));

const amount = (v: string | undefined) => (v ? new Decimal(v).toFixed() : '');
export const movementLikeKey = (m: CashMovement): string =>
  [m.date, m.kind, amount(m.amountUSD), amount(m.amountTHB)].join('|');
export const dividendLikeKey = (d: Dividend): string =>
  [d.payDate, d.symbol.toUpperCase(), amount(d.grossUSD)].join('|');

function classify<T extends { id: string }>(
  rows: readonly CsvRecord<T>[],
  problems: (r: T) => string[],
  existingIds: ReadonlySet<string>,
  existingKeys: ReadonlySet<string>,
  likeKey: (r: T) => string,
): PreviewRow<T>[] {
  return rows.map((r) => {
    if (!r.record || r.errors.length) return { line: r.line, status: 'error', errors: r.errors };
    const fields = problems(r.record);
    if (fields.length) return { line: r.line, status: 'error', record: r.record, errors: storeErrors(fields) };
    const status: RowStatus = existingIds.has(r.record.id)
      ? 'exists'
      : existingKeys.has(likeKey(r.record))
        ? 'similar'
        : 'new';
    return { line: r.line, status, record: r.record, errors: [] };
  });
}

export async function previewCsv(db: EmidDB, read: CsvRows): Promise<CsvPreview> {
  if (read.kind === 'movements') {
    const existing = (await db.cash.toArray()) as CashMovement[];
    return {
      kind: 'movements',
      rows: classify(
        read.rows,
        movementProblems,
        new Set(existing.map((m) => m.id)),
        new Set(existing.filter((m) => m.date && m.kind).map(safeKey(movementLikeKey))),
        movementLikeKey,
      ),
    };
  }
  const existing = (await db.dividends.toArray()) as Dividend[];
  return {
    kind: 'dividends',
    rows: classify(
      read.rows,
      dividendProblems,
      new Set(existing.map((d) => d.id)),
      new Set(existing.filter((d) => d.payDate && d.symbol).map(safeKey(dividendLikeKey))),
      dividendLikeKey,
    ),
  };
}

/** A stored row that fails validation (an old backup) must not break the preview: it just matches nothing. */
const safeKey =
  <T>(key: (r: T) => string) =>
  (r: T): string => {
    try {
      return key(r);
    } catch {
      return '';
    }
  };

/**
 * Writes the chosen rows in one transaction, each through the same checks as the form, tagged with `batchId` so the
 * import can be undone as a whole. Returns how many were written.
 */
export async function commitCsv(
  db: EmidDB,
  preview: CsvPreview,
  withSimilar: boolean,
  batchId: string,
): Promise<number> {
  const take = (s: RowStatus) => s === 'new' || (withSimilar && s === 'similar');
  if (preview.kind === 'movements') {
    const rows = preview.rows
      .filter((r) => take(r.status) && r.record)
      .map((r) => movementRecord({ ...r.record!, batchId }));
    await db.transaction('rw', db.cash, () => db.cash.bulkPut(rows));
    return rows.length;
  }
  const rows = preview.rows
    .filter((r) => take(r.status) && r.record)
    .map((r) => {
      const { whtRate: _r, netUSD: _n, ...d } = r.record!;
      return dividendRecord({ ...d, batchId });
    });
  await db.transaction('rw', db.dividends, () => db.dividends.bulkPut(rows));
  return rows.length;
}

/** Removes every row of one import, and any MANUAL split the user set on those movements. */
export async function undoCsv(db: EmidDB, batchId: string): Promise<number> {
  return db.transaction('rw', db.cash, db.dividends, db.kv, async () => {
    const cash = (await db.cash.filter((m: CashMovement) => m.batchId === batchId).primaryKeys()) as string[];
    const divs = (await db.dividends.filter((d: Dividend) => d.batchId === batchId).primaryKeys()) as string[];
    await db.cash.bulkDelete(cash);
    await db.dividends.bulkDelete(divs);
    const s = await readTaxSettings(db);
    const gone = new Set(cash);
    if (Object.keys(s.manual).some((id) => gone.has(id))) {
      const manual = Object.fromEntries(Object.entries(s.manual).filter(([id]) => !gone.has(id)));
      await db.kv.put({ key: TAX_SETTINGS_KEY, value: { ...s, manual } });
    }
    return cash.length + divs.length;
  });
}
