import Dexie, { type EntityTable } from 'dexie';
import type { InvoiceCancellation, SourceDocument, Transaction } from '@/domain/types';

export interface KvRow {
  key: string;
  value: unknown;
}

/** Placeholder rows for later milestones; typed loosely until their features land (M4, M9). */
type Row = Record<string, unknown>;

export type EmidDB = Dexie & {
  documents: EntityTable<SourceDocument, 'id'>;
  cancellations: EntityTable<InvoiceCancellation, 'id'>;
  transactions: EntityTable<Transaction, 'id'>;
  holdingsSnapshots: Dexie.Table<Row, [string, string]>;
  dividends: Dexie.Table<Row, string>;
  cash: Dexie.Table<Row, string>;
  fx: Dexie.Table<Row, [string, string, string]>;
  lots: Dexie.Table<Row, string>;
  taxYears: Dexie.Table<Row, number>;
  kv: EntityTable<KvRow, 'key'>;
};

export const DB_NAME = 'emidnote';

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

export function openDb(name = DB_NAME): EmidDB {
  const db = new Dexie(name) as EmidDB;
  db.version(1).stores(SCHEMA_V1);
  return db;
}

let instance: EmidDB | undefined;
export function getDb(): EmidDB {
  instance ??= openDb();
  return instance;
}
