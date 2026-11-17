/// <reference lib="webworker" />
import { openDb, type EmidDB } from '@/db/dexie';
import { setVaultKeys } from '@/db/vault';
import type { Transaction } from '@/domain/types';
import { buildTaxModel } from '@/domain/tax/model';
import type { StatementPoint } from '@/domain/tax/statementDividends';
import type { DepositInput } from '@/domain/tax/depositStatements';
import type { PackDocument } from '@/export/taxPack/build';
import type { TaxFromWorker, TaxPackRequest, TaxToWorker } from './taxProtocol';

declare const self: DedicatedWorkerGlobalScope;

/**
 * The tax engine off the main thread (performance audit: 63 ms at 2,000 rows and 617 ms at 20,000 on every save, with
 * the FIFO ledger the largest part). Reading the transaction table happens here too.
 */
const dbs = new Map<string, EmidDB>();
/** The user's database or the demo one, opened once each. */
function dbOf(name: string): EmidDB {
  let db = dbs.get(name);
  if (!db) {
    db = openDb(name);
    dbs.set(name, db);
  }
  return db;
}

interface Loaded {
  transactions: Transaction[];
  statements: StatementPoint[];
  /** M9: KKP deposit statements (Dime! Save / FCD). */
  deposits: DepositInput[];
  /**
   * The ledger for these transactions, kept across saves of the user's own tax records. It travels with the data it
   * was built from: reading `cache.memo` after an await could pair old transactions with a newer version's memo
   * (review).
   */
  memo: Map<string, unknown>;
}

let cache: { version: string; data: Promise<Loaded> } | null = null;

function load(dbName: string, signature: string): Promise<Loaded> {
  // The same row counts in the demo and the user's database must not share a cache entry.
  const version = `${dbName}|${signature}`;
  if (cache?.version === version) return cache.data;
  const db = dbOf(dbName);
  const data = (async () => {
    const [transactions, statementDocs, depositDocs] = await Promise.all([
      db.transactions.toArray(),
      db.documents.where('docType').equals('OFFSHORE_MONTHLY_STATEMENT').toArray(),
      db.documents.where('docType').equals('DEPOSIT_STATEMENT').toArray(),
    ]);
    const statements = statementDocs
      .filter((d) => d.statement && !d.ignoredAt)
      .map((d): StatementPoint => ({ ...d.statement!, documentId: d.id }));
    const deposits = depositDocs
      .filter((d) => d.deposit && !d.ignoredAt)
      .map((d): DepositInput => ({ documentId: d.id, fileName: d.fileName, deposit: d.deposit! }));
    return { transactions, statements, deposits, memo: new Map<string, unknown>() };
  })();
  const entry = { version, data };
  cache = entry;
  // A failed read must not be served again for the same version: let the next request retry.
  data.catch(() => {
    if (cache === entry) cache = null;
  });
  return data;
}

/** Only the documents the pack lists, and only the fields it prints (not the stored PDF bytes or page text). */
async function packDocuments(db: EmidDB, ids: readonly string[]): Promise<PackDocument[]> {
  const docs = await db.documents.bulkGet([...ids]);
  return docs
    .filter((d) => d !== undefined)
    .map((d) => ({
      id: d.id,
      fileName: d.fileName,
      docType: d.docType,
      taxInvoiceNo: d.taxInvoiceNo,
      documentNo: d.documentNo,
      effectiveDate: d.effectiveDate,
      issueDate: d.issueDate,
    }));
}

/** M7: the tax pack, from the model the page shows (same input, same ledger memo), so its figures match the page. */
async function buildPack(
  id: number,
  dbName: string,
  version: string,
  input: TaxToWorker['input'],
  req: TaxPackRequest,
) {
  const { transactions, statements, deposits, memo } = await load(dbName, version);
  const model = buildTaxModel({ ...input, transactions, statements, depositStatements: deposits }, memo);
  const [{ buildTaxPack, packDocumentIds }, { makePackFile }] = await Promise.all([
    import('@/export/taxPack/build'),
    import('@/export/taxPack/make'),
  ]);
  const documents = await packDocuments(dbOf(dbName), packDocumentIds(model, transactions, req.year));
  const pack = buildTaxPack({
    model,
    meta: { year: req.year, createdAt: req.createdAt, ...(req.taxpayerName ? { taxpayerName: req.taxpayerName } : {}) },
    settings: input.settings,
    draftTwoYear: input.draftTwoYear,
    transactions,
    documents,
  });
  const file = await makePackFile(pack, req.format);
  const reply: TaxFromWorker = { id, type: 'pack', file: file.data, name: file.name, mime: file.type };
  self.postMessage(reply, [file.data]);
}

self.onmessage = async (e: MessageEvent<TaxToWorker>) => {
  const { id, version, input, pack, vault, db: dbName } = e.data;
  setVaultKeys(vault ? { record: vault } : null);
  try {
    if (pack) {
      await buildPack(id, dbName, version, input, pack);
      return;
    }
    const t0 = performance.now();
    const { transactions, statements, deposits, memo } = await load(dbName, version);
    const t1 = performance.now();
    // The page needs neither every lot nor the movements list: only the unmatched sales cross the boundary.
    const { ledger, movements, ...model } = buildTaxModel(
      { ...input, transactions, statements, depositStatements: deposits },
      memo,
    );
    const reply: TaxFromWorker = {
      id,
      type: 'model',
      model: { ...model, ledger: { unmatched: ledger.unmatched } },
      ms: { read: Math.round(t1 - t0), build: Math.round(performance.now() - t1) },
    };
    self.postMessage(reply);
  } catch (err) {
    // No data in the message: the error name and text only.
    self.postMessage({
      id,
      type: 'error',
      message: err instanceof Error ? `${err.name}: ${err.message}` : 'error',
    } satisfies TaxFromWorker);
  }
};
