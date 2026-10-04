/// <reference lib="webworker" />
import { openDb } from '@/db/dexie';
import type { InvoiceCancellation, SourceDocument, Transaction } from '@/domain/types';
import { buildDashboard, type DashboardModel } from '@/features/dashboard/model';
import { sampleTransactions } from '@/features/dashboard/sample';
import { buildReviewItems, countBySeverity } from '@/review/items';
import { hashString } from '@/lib/hash';
import type { DashFromWorker, DashToWorker, LedgerStats, ModelSection } from './dashboardProtocol';

declare const self: DedicatedWorkerGlobalScope;

/**
 * Dashboard data off the main thread: reading every document and transaction from IndexedDB (structured-clone
 * decoding of parsed rows and PDF blobs), the cost-lot engine and the metrics all run here, so the page never
 * freezes, however big the ledger is.
 */
const db = openDb();

interface Snapshot {
  version: string;
  transactions: Transaction[];
  docs: SourceDocument[];
  cancellations: InvoiceCancellation[];
  stats: LedgerStats;
}
let snapshot: Promise<Snapshot> | null = null;
let snapshotVersion = '';
let sample: { today: string; txs: Transaction[] } | null = null;
/** Currency-independent results per data set (see buildDashboard's memo); dropped when the data changes. */
const memos = new Map<string, Map<string, unknown>>();

/** The database as of `version`; read once per version, shared by concurrent requests. */
function load(version: string): Promise<Snapshot> {
  if (!snapshot || snapshotVersion !== version) {
    snapshotVersion = version;
    memos.delete('db');
    snapshot = read(version);
  }
  return snapshot;
}

async function read(version: string): Promise<Snapshot> {
  const [transactions, docs, cancellations] = await Promise.all([
    db.transactions.toArray(),
    db.documents.toArray(),
    db.cancellations.toArray(),
  ]);
  const counted = transactions.filter((t) => !t.excludedReason);
  return {
    version,
    transactions,
    docs,
    cancellations,
    stats: {
      documents: docs.length,
      counted: counted.length,
      needsReview: docs.filter((d) => d.parseStatus === 'needs_review').length,
      ...(counted.length
        ? { lastTrade: counted.reduce((m, t) => (t.tradeDate > m ? t.tradeDate : m), counted[0]!.tradeDate) }
        : {}),
    },
  };
}

const SKIP = new Set(['empty', 'tradeCount', 'currency']);
function hashes(model: DashboardModel): Partial<Record<ModelSection, string>> {
  return Object.fromEntries(
    Object.entries(model)
      .filter(([k]) => !SKIP.has(k))
      .map(([k, v]) => [k, hashString(JSON.stringify(v))]),
  ) as Partial<Record<ModelSection, string>>;
}

const post = (msg: DashFromWorker) => self.postMessage(msg);

self.onmessage = async (e: MessageEvent<DashToWorker>) => {
  const msg = e.data;
  try {
    const t0 = performance.now();
    const snap = await load(msg.version);
    const t1 = performance.now();
    if (msg.type === 'decide') {
      // The nav badge can wait: let a Dashboard request waiting on the same read go first.
      await new Promise((r) => setTimeout(r, 0));
      const items = buildReviewItems({
        docs: snap.docs,
        transactions: snap.transactions,
        cancellations: snap.cancellations,
      });
      post({ type: 'decide', id: msg.id, count: countBySeverity(items).decide });
      return;
    }
    let txs = snap.transactions;
    if (msg.sample) {
      if (sample?.today !== msg.today) {
        sample = { today: msg.today, txs: sampleTransactions(msg.today) };
        memos.delete('sample');
      }
      txs = sample.txs;
    }
    const memoKey = msg.sample ? 'sample' : 'db';
    if (!memos.has(memoKey)) memos.set(memoKey, new Map());
    const model = buildDashboard(txs, msg.sample ? [] : snap.docs, msg.filters, msg.today, memos.get(memoKey));
    post({
      type: 'model',
      id: msg.id,
      model,
      hashes: hashes(model),
      stats: snap.stats,
      hasThai: txs.some((t) => t.market === 'TH' && !t.excludedReason),
      ms: { read: Math.round(t1 - t0), build: Math.round(performance.now() - t1) },
    });
  } catch (err) {
    post({ type: 'error', id: msg.id, message: err instanceof Error ? err.name : 'Error' });
  }
};
