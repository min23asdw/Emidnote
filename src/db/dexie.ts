import Dexie, { type EntityTable } from 'dexie';
import type { AuditEntry, InvoiceCancellation, SourceDocument, Transaction } from '@/domain/types';
import type { CashMovement, Dividend, TaxYear } from '@/domain/tax/types';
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
  /** M6: cash movements entered by hand; M9: or imported from the CSV template. */
  cash: EntityTable<CashMovement, 'id'>;
  fx: Dexie.Table<Row, [string, string, string]>;
  lots: Dexie.Table<Row, string>;
  taxYears: EntityTable<TaxYear, 'year'>;
  kv: EntityTable<KvRow, 'key'>;
  audit: EntityTable<AuditEntry, 'id'>;
};

export const DB_NAME = 'emidnote';
/** Latest schema version; backups record it (spec §9.5). */
export const DB_VERSION = 2;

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
  return db;
}

let instance: EmidDB | undefined;
export function getDb(): EmidDB {
  instance ??= openDb();
  return instance;
}
