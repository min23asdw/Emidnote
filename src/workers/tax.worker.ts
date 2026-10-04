/// <reference lib="webworker" />
import { openDb } from '@/db/dexie';
import type { Transaction } from '@/domain/types';
import { buildTaxModel } from '@/domain/tax/model';
import type { StatementPoint } from '@/domain/tax/statementDividends';
import type { TaxFromWorker, TaxToWorker } from './taxProtocol';

declare const self: DedicatedWorkerGlobalScope;

/**
 * The tax engine off the main thread (performance audit: 63 ms at 2,000 rows and 617 ms at 20,000 on every save, with
 * the FIFO ledger the largest part). Reading the transaction table happens here too.
 */
const db = openDb();

let cache: {
  version: string;
  data: Promise<{ transactions: Transaction[]; statements: StatementPoint[] }>;
  /** The ledger for these transactions, kept across saves of the user's own tax records. */
  memo: Map<string, unknown>;
} | null = null;

function load(version: string) {
  if (cache?.version === version) return cache.data;
  const data = (async () => {
    const [transactions, statementDocs] = await Promise.all([
      db.transactions.toArray(),
      db.documents.where('docType').equals('OFFSHORE_MONTHLY_STATEMENT').toArray(),
    ]);
    const statements = statementDocs
      .filter((d) => d.statement && !d.ignoredAt)
      .map((d): StatementPoint => ({ ...d.statement!, documentId: d.id }));
    return { transactions, statements };
  })();
  cache = { version, data, memo: new Map() };
  return data;
}

self.onmessage = async (e: MessageEvent<TaxToWorker>) => {
  const { id, version, input } = e.data;
  try {
    const t0 = performance.now();
    const { transactions, statements } = await load(version);
    const t1 = performance.now();
    const { ledger, ...model } = buildTaxModel({ ...input, transactions, statements }, cache!.memo);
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
