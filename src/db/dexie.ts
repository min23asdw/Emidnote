import Dexie, { type EntityTable } from 'dexie';
import type { AuditEntry, InvoiceCancellation, SourceDocument, Transaction } from '@/domain/types';
import type { ImportTemplate } from '@/domain/importTemplate';
import type { CashMovement, Dividend, TaxYear, ThaiDividend } from '@/domain/tax/types';
import { encryptionMiddleware } from './encryptionMiddleware';

export interface KvRow {
  key: string;
  value: unknown;
}

/** Placeholder rows for later milestones; typed loosely until their features land (M9). */
type Row = Record<string, unknown>;

export type EmidDB = Dexie & {
  documents: EntityTable<SourceDocument, 'id'>;
  cancellations: EntityTable<InvoiceCancellation, 'id'>;
  transactions: EntityTable<Transaction, 'id'>;
  holdingsSnapshots: Dexie.Table<Row, [string, string]>;
  /** M6: entered by hand on the Tax page (no dividend notice parser yet). */
  dividends: EntityTable<Dividend, 'id'>;
  /** v3: dividends from Thai (SET) companies, entered by hand (THB, taxed in the year paid). */
  thaiDividends: EntityTable<ThaiDividend, 'id'>;
  /** M6: cash movements entered by hand; M9: or imported from the CSV template. */
  /** v4: saved column mappings of the spreadsheet import. */
  importTemplates: EntityTable<ImportTemplate, 'id'>;
  cash: EntityTable<CashMovement, 'id'>;
  fx: Dexie.Table<Row, [string, string, string]>;
  lots: Dexie.Table<Row, string>;
  taxYears: EntityTable<TaxYear, 'year'>;
  kv: EntityTable<KvRow, 'key'>;
  audit: EntityTable<AuditEntry, 'id'>;
};

const DB_NAME = 'emidnote';
/** Latest schema version; backups record it (spec §9.5). */
export const DB_VERSION = 4;

/** Spec §3 schema v1. Every schema change needs a new version() with an upgrade() and a test. */
export const SCHEMA_V1 = {
  documents:
    'id, docKey, taxInvoiceNo, docType, effectiveDate, emailDate, importBatchId, parseStatus, status, voidedBy',
  cancellations: 'id, cancelledInvoiceNo, status',
  holdingsSnapshots: '[month+symbol], month',
  transactions: 'id, &dedupeKey, tradeKey, documentId, symbol, type, market, tradeDate, [symbol+tradeDate]',
  dividends: 'id, symbol, payDate',
  cash: 'id, date, kind',
  fx: '[pair+date+kind], date',
  lots: 'id, symbol, openDate',
  taxYears: 'year',
  kv: 'key',
} as const;

/**
 * v2 (M2): `audit` table for Review decisions (spec §10.3.6). The new document/cancellation/issue fields are
 * optional and unindexed, so existing rows need no transformation; the upgrade only stamps the migration in kv.
 */
export const SCHEMA_V2 = { ...SCHEMA_V1, audit: 'id, at, action' } as const;

/** v3: `thaiDividends` table (Thai dividend tax). New table only, so no row needs transforming. */
export const SCHEMA_V3 = { ...SCHEMA_V2, thaiDividends: 'id, symbol, payDate' } as const;

/** v4: `importTemplates` table (spreadsheet import). New table only, so no row needs transforming. */
export const SCHEMA_V4 = { ...SCHEMA_V3, importTemplates: 'id, name' } as const;

export function openDb(name = DB_NAME): EmidDB {
  const db = new Dexie(name) as EmidDB;
  // M8: seals rows while encryption at rest is on; a no-op on plain rows otherwise (spec §9.3).
  db.use(encryptionMiddleware);
  db.version(1).stores(SCHEMA_V1);
  db.version(2)
    .stores(SCHEMA_V2)
    .upgrade(async (tx) => {
      await tx.table('kv').put({ key: 'migration.v2', value: new Date().toISOString() });
    });
  db.version(3).stores(SCHEMA_V3);
  db.version(4).stores(SCHEMA_V4);
  return db;
}

/**
 * Demo data for the tour (user feedback: Transactions, Review and Tax should open before any import, on sample data
 * clearly marked as such). It lives in its own database, so nothing the user imports or backs up is ever mixed with it.
 */
export const DEMO_DB_NAME = 'emidnote-demo';

let instance: EmidDB | undefined;
let demoInstance: EmidDB | undefined;
let demoActive = false;

/** The user's own database, whatever page is open (navigation, import, backup, settings). */
export function getRealDb(): EmidDB {
  instance ??= openDb();
  return instance;
}

export function getDemoDb(): EmidDB {
  demoInstance ??= openDb(DEMO_DB_NAME);
  return demoInstance;
}

/**
 * Set by the layout before a page renders: true while a page that needs documents is shown on demo data. Pages keep
 * calling getDb() and read the demo database without knowing it.
 */
export function setDemoActive(on: boolean): void {
  demoActive = on;
}

/** The database the current page works on: the user's own, or the demo one during the tour. */
export function getDb(): EmidDB {
  return demoActive ? getDemoDb() : getRealDb();
}
