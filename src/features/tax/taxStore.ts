import { z } from 'zod';
import Decimal from 'decimal.js';
import type { EmidDB } from '@/db/dexie';
import { bumpDataRev } from '@/db/dataRev';
import type { DecStr, ISODate } from '@/domain/types';
import { whtRateOf } from '@/domain/tax/ftc';
import { NUM } from './fmt';
import {
  DEFAULT_TAX_SETTINGS,
  type CashMovement,
  type Dividend,
  type TaxSettings,
  type TaxYear,
  type ThaiDividend,
  type ThaiDividendOption,
} from '@/domain/tax/types';

/** Reads and validated writes for the Tax page's own records (cash, dividends, tax years, settings). */

export const TAX_SETTINGS_KEY = 'tax.settings';

/** Far above any real amount, far below what makes Decimal slow; stops a mistyped 20-digit number (audit). */
const MAX_AMOUNT = new Decimal('1e12');
const isNum = (v: string) => NUM.test(v) && v.length <= 24;

/** A non-negative decimal string of sane size. */
export const money = z
  .string()
  .trim()
  .refine(isNum, 'number')
  .refine((v) => !isNum(v) || new Decimal(v).lte(MAX_AMOUNT), 'too large');
/** An exchange rate: > 0 and plausible for THB per USD. */
export const rate = z
  .string()
  .trim()
  .refine(isNum, 'number')
  .refine((v) => !isNum(v) || (new Decimal(v).gt(0) && new Decimal(v).lte(10_000)), 'rate');

const DAY_MS = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/**
 * A real calendar day (Date.parse rolls 2024-02-31 over to March, so round-trip it) from 2000 up to a year ahead.
 * Anything later is a typo, and would add a far-future year to the year picker (audit).
 */
export const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'date')
  .refine((v) => isoDay(Date.parse(`${v}T00:00:00Z`) || 0) === v, 'date')
  .refine((v) => v >= '2000-01-01' && v <= isoDay(Date.now() + 366 * DAY_MS), 'date range');

const movementBase = z
  .object({
    id: z.string().min(1),
    date,
    kind: z.enum([
      'THB_TO_USD',
      'USD_TO_THB',
      'DEPOSIT_THB',
      'WITHDRAW_THB',
      'DEPOSIT_USD',
      'WITHDRAW_USD',
      'INTEREST',
    ]),
    amountUSD: money.optional(),
    amountTHB: money.optional(),
    fx: rate.optional(),
    isRemittanceToThailand: z.boolean(),
    source: z.enum(['PARSED', 'MANUAL', 'CSV_IMPORT']),
    evidenceRef: z.string().max(200).optional(),
    note: z.string().max(500).optional(),
    batchId: z.string().max(80).optional(),
  })
  // Every kind that moves USD feeds the pools, which work in USD.
  .refine((m) => m.kind === 'DEPOSIT_THB' || m.kind === 'WITHDRAW_THB' || m.amountUSD !== undefined, {
    message: 'required',
    path: ['amountUSD'],
  });

/**
 * Saving a remittance also needs a way to value it in baht: without a rate or a THB amount it would count as 0 THB
 * of income (audit). Reads stay lenient so older rows still show, with the FX_MISSING warning.
 */
const movementSave = movementBase.refine(
  (m) => !(m.kind === 'USD_TO_THB' && m.isRemittanceToThailand) || m.fx !== undefined || m.amountTHB !== undefined,
  { message: 'required', path: ['fx'] },
);

const dividendSchema = z
  .object({
    id: z.string().min(1),
    symbol: z.string().trim().min(1).max(24),
    payDate: date,
    grossUSD: money,
    whtUSD: money,
    fxAtPay: rate.optional(),
    note: z.string().max(500).optional(),
    source: z.enum(['MANUAL', 'CSV_IMPORT']).optional(),
    batchId: z.string().max(80).optional(),
  })
  // zod 4 runs refinements even after a field failed, so only compare well-formed numbers.
  .refine((d) => !isNum(d.whtUSD) || !isNum(d.grossUSD) || new Decimal(d.whtUSD).lte(d.grossUSD), {
    message: 'wht > gross',
    path: ['whtUSD'],
  });

/** Thai dividends: gross > 0, 0 <= WHT <= gross, a credit rate from the fixed list. */
const thaiDividendSchema = z
  .object({
    id: z.string().min(1),
    symbol: z.string().trim().min(1).max(24),
    payDate: date,
    grossTHB: money.refine((v) => !isNum(v) || new Decimal(v).gt(0), 'positive'),
    whtTHB: money,
    creditRate: z.enum(['30', '25', '23', '20', '0']),
    note: z.string().max(500).optional(),
    source: z.literal('MANUAL'),
  })
  .refine((d) => !isNum(d.whtTHB) || !isNum(d.grossTHB) || new Decimal(d.whtTHB).lte(d.grossTHB), {
    message: 'wht > gross',
    path: ['whtTHB'],
  });

const taxYearSchema = z.object({
  year: z.number().int().min(2000).max(2200),
  residentDays: z.number().int().min(0).max(366).optional(),
  otherIncome: z.array(
    z.object({
      id: z.string().min(1),
      section: z.enum(['40(1)', '40(2)', '40(4)', '40(5)', '40(6)', '40(7)', '40(8)']),
      amount: money,
      whtPaid: money.optional(),
      expense: money.optional(),
    }),
  ),
  deductions: z.array(
    z.object({ id: z.string().min(1), code: z.string().max(40), label: z.string().max(120), amount: money }),
  ),
  notes: z.string().max(2000).optional(),
  thaiDividendOption: z.enum(['FINAL', 'INCLUDE']).optional(),
});

// zod 4: z.record over an enum would demand every key.
const splitSchema = z.partialRecord(z.enum(['PRE2024', 'PRINCIPAL', 'DIV', 'GAIN', 'INTEREST']), money);
const settingsSchema = z.object({
  costMethod: z.enum(['FIFO', 'AVERAGE', 'SPECIFIC_ID']),
  policy: z.enum(['PRE2024_FIRST_THEN_PRINCIPAL', 'PRINCIPAL_FIRST', 'PRO_RATA', 'GAINS_FIRST', 'MANUAL']),
  pre2024USD: money,
  pre2024Evidence: z.string().max(500).optional(),
  lossNetting: z.boolean(),
  gainSection: z.enum(['40(4)(ช)', '40(8)']),
  manual: z.record(z.string(), splitSchema),
  unmatchedCostUSD: z.record(z.string(), money),
  ignoredCorporateActions: z.array(z.string().max(200)).max(500),
  noRemittanceYears: z.array(z.number().int().min(2000).max(2200)).max(200),
});

/** Invalid input. `fields` are paths such as `amountUSD` or `otherIncome.0.amount`, for marking the right input. */
export class TaxInputError extends Error {
  constructor(readonly fields: string[]) {
    super(`invalid: ${fields.join(', ')}`);
    this.name = 'TaxInputError';
  }
}

/** M9: a movement as `saveMovement` writes it. */
export function movementRecord(m: CashMovement): CashMovement {
  const v = check(movementSave, compact(m)) as CashMovement;
  return { ...v, isRemittanceToThailand: v.kind === 'USD_TO_THB' && v.isRemittanceToThailand };
}

/** M9: a dividend as `saveDividend` writes it (net and rate recomputed). */
export function dividendRecord(d: Omit<Dividend, 'whtRate' | 'netUSD'>): Dividend {
  const v = check(dividendSchema, compact(d));
  return {
    ...v,
    symbol: v.symbol.toUpperCase(),
    whtRate: whtRateOf(v.grossUSD, v.whtUSD),
    netUSD: new Decimal(v.grossUSD).minus(v.whtUSD).toFixed(),
  };
}

/** A Thai dividend as `saveThaiDividend` writes it (symbol upper-cased). */
/** A Thai dividend as the form sends it: the company tax rate may still be unpicked, which the schema refuses. */
export type ThaiDividendInput = Omit<ThaiDividend, 'creditRate'> & { creditRate: ThaiDividend['creditRate'] | '' };

export function thaiDividendRecord(d: ThaiDividendInput): ThaiDividend {
  const v = check(thaiDividendSchema, compact(d)) as ThaiDividend;
  return { ...v, symbol: v.symbol.toUpperCase() };
}

export function check<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) {
    throw new TaxInputError([...new Set(r.error.issues.map((i) => (i.path.length ? i.path.join('.') : i.message)))]);
  }
  return r.data;
}

/** Drop empty strings from optional fields so they are absent rather than "". */
function compact<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v !== undefined)) as T;
}

function settingsFrom(stored: unknown): TaxSettings {
  const raw = (stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>;
  // Field by field: one malformed value (an old backup, a hand edit) falls back alone, so the next save can't wipe
  // the user's other choices with defaults.
  const shape = settingsSchema.shape as Record<string, z.ZodType>;
  const out: Record<string, unknown> = { ...DEFAULT_TAX_SETTINGS };
  for (const [k, schema] of Object.entries(shape)) {
    if (!(k in raw)) continue;
    if (k === 'manual' || k === 'unmatchedCostUSD') {
      // Per entry, so one bad entry doesn't drop the others.
      const entries = raw[k] && typeof raw[k] === 'object' ? Object.entries(raw[k] as object) : [];
      const item = k === 'manual' ? splitSchema : money;
      out[k] = Object.fromEntries(entries.filter(([, v]) => item.safeParse(v).success));
      continue;
    }
    const r = schema.safeParse(raw[k]);
    if (r.success && r.data !== undefined) out[k] = r.data;
  }
  // The ledger is never given per-sale lot choices, so SPECIFIC_ID would run as FIFO under a wrong label.
  if (out.costMethod === 'SPECIFIC_ID') out.costMethod = 'FIFO';
  return out as unknown as TaxSettings;
}

export async function readTaxSettings(db: EmidDB): Promise<TaxSettings> {
  return settingsFrom((await db.kv.get(TAX_SETTINGS_KEY))?.value);
}

/**
 * Read–change–write inside one IndexedDB transaction, so two quick saves (or two tabs) can't overwrite each other
 * (audit). `change` gets the current settings and returns the fields to replace.
 */
export async function updateTaxSettings(
  db: EmidDB,
  change: (current: TaxSettings) => Partial<TaxSettings>,
): Promise<TaxSettings> {
  return db.transaction('rw', db.kv, async () => {
    const current = settingsFrom((await db.kv.get(TAX_SETTINGS_KEY))?.value);
    const next = check(settingsSchema, { ...current, ...change(current) }) as TaxSettings;
    await db.kv.put({ key: TAX_SETTINGS_KEY, value: next });
    return next;
  });
}

export const saveTaxSettings = (db: EmidDB, patch: Partial<TaxSettings>): Promise<TaxSettings> =>
  updateTaxSettings(db, () => patch);

/**
 * Rows that pass the same checks as a save; anything else (a bad restore, a hand edit) is counted, not used.
 * A dividend's net and rate are recomputed rather than trusted.
 */
export async function readTaxRecords(db: EmidDB): Promise<{
  movements: CashMovement[];
  dividends: Dividend[];
  thaiDividends: ThaiDividend[];
  taxYears: TaxYear[];
  rejected: number;
}> {
  const [m, d, y, th] = await Promise.all([
    db.cash.orderBy('date').toArray(),
    db.dividends.orderBy('payDate').toArray(),
    db.taxYears.toArray(),
    db.thaiDividends.orderBy('payDate').toArray(),
  ]);
  const keep = <T>(rows: T[], schema: z.ZodType): T[] => rows.filter((r) => schema.safeParse(r).success);
  const movements = keep(m, movementBase);
  const dividends = keep(d, dividendSchema).map((x) => ({
    ...x,
    whtRate: whtRateOf(x.grossUSD, x.whtUSD),
    netUSD: new Decimal(x.grossUSD).minus(x.whtUSD).toFixed(),
  }));
  const taxYears = keep(y, taxYearSchema);
  const thaiDividends = keep(th, thaiDividendSchema);
  return {
    movements,
    dividends,
    thaiDividends,
    taxYears,
    rejected:
      m.length +
      d.length +
      y.length +
      th.length -
      movements.length -
      dividends.length -
      taxYears.length -
      thaiDividends.length,
  };
}

export async function saveMovement(db: EmidDB, m: CashMovement): Promise<void> {
  await db.cash.put(movementRecord(m));
  await bumpDataRev(db);
}

export async function deleteMovement(db: EmidDB, id: string): Promise<void> {
  await db.transaction('rw', db.cash, db.kv, async () => {
    await db.cash.delete(id);
    const s = await readTaxSettings(db);
    if (s.manual[id]) {
      const { [id]: _gone, ...manual } = s.manual;
      await db.kv.put({ key: TAX_SETTINGS_KEY, value: { ...s, manual } });
    }
  });
  await bumpDataRev(db);
}

export async function saveDividend(db: EmidDB, d: Omit<Dividend, 'whtRate' | 'netUSD'>): Promise<void> {
  await db.dividends.put(dividendRecord(d));
  // An edit keeps the row count: the Dashboard's signature (useDbVersion) follows the data revision instead.
  await bumpDataRev(db);
}

export async function deleteDividend(db: EmidDB, id: string): Promise<void> {
  await db.dividends.delete(id);
  await bumpDataRev(db);
}

export async function saveThaiDividend(db: EmidDB, d: ThaiDividendInput): Promise<void> {
  await db.thaiDividends.put(thaiDividendRecord(d));
  await bumpDataRev(db);
}

export async function deleteThaiDividend(db: EmidDB, id: string): Promise<void> {
  await db.thaiDividends.delete(id);
  await bumpDataRev(db);
}

export async function saveTaxYear(db: EmidDB, y: TaxYear): Promise<void> {
  const v = check(taxYearSchema, {
    ...compact(y),
    otherIncome: y.otherIncome.map(compact),
    deductions: y.deductions.map((d) => ({ ...compact(d), label: d.label })),
  });
  await db.taxYears.put(v as TaxYear);
}

/**
 * The year form's save: its own figures, with the Thai dividend option as stored. The form stays mounted with the
 * record it opened with, so the option it carries can be older than the one chosen since in the Thai dividend card.
 */
export async function saveYearFacts(db: EmidDB, y: TaxYear): Promise<void> {
  await db.transaction('rw', db.taxYears, async () => {
    const { thaiDividendOption: _stale, ...facts } = y;
    const stored = (await db.taxYears.get(y.year))?.thaiDividendOption;
    await saveTaxYear(db, { ...facts, ...(stored ? { thaiDividendOption: stored } : {}) });
  });
}

/** The Thai dividend option of one year, leaving the rest of the stored year as it is. */
export async function setThaiDividendOption(db: EmidDB, year: number, option: ThaiDividendOption): Promise<void> {
  await db.transaction('rw', db.taxYears, async () => {
    const stored = (await db.taxYears.get(year)) ?? { year, otherIncome: [], deductions: [] };
    await saveTaxYear(db, { ...stored, thaiDividendOption: option });
  });
}

/** BOT rates the user stored (spec §7.3: entered or imported by the user, never fetched). */
export async function readFxByDate(db: EmidDB): Promise<Map<ISODate, DecStr>> {
  const rows = (await db.fx.toArray()) as { date?: string; pair?: string; kind?: string; rate?: string }[];
  return new Map(
    rows
      .filter(
        (r) => r.pair === 'USDTHB' && r.kind === 'BOT_AVG_BUY_TT' && r.date && r.rate && rate.safeParse(r.rate).success,
      )
      .map((r) => [r.date!, r.rate!]),
  );
}

export const newId = (prefix: string): string => `${prefix}_${crypto.randomUUID()}`;
