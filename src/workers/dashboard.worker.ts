/// <reference lib="webworker" />
import { openDb } from '@/db/dexie';
import { setVaultKeys } from '@/db/vault';
import type { InvoiceCancellation, SourceDocument, Transaction } from '@/domain/types';
import { applyCorporateActions, detectCorporateActions, type CorporateAction } from '@/domain/corporateActions';
import { readTaxSettings } from '@/features/tax/taxStore';
import { buildDashboard, type DashboardModel } from '@/features/dashboard/model';
import { sampleTransactions } from '@/features/dashboard/sample';
import { buildReviewItems, countBySeverity } from '@/review/items';
import { hashString } from '@/lib/hash';
import { ensureColors, readColorStore, sectorOverrides, tickersOf } from '@/features/colors/colorStore';
import { assignColors, EMPTY_STORE, resolveColors, type SectorKey } from '@/features/colors/tickerColors';
import type { DashFromWorker, DashToWorker, LedgerStats, ModelSection } from './dashboardProtocol';
import type { PerfTrade } from '@/domain/performance';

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
  /** Ticker colours (new tickers were given theirs and stored while reading). */
  colors: Record<string, string>;
  /** Ticker sectors, the user's choices included. */
  sectors: Record<string, SectorKey>;
  /**
   * M9: splits and ticker changes from the monthly statements (minus those turned off), detected once per data set
   * over the whole history and only applied per filter (performance audit: detecting per period change cost ~100 ms
   * at 20,000 rows).
   */
  actions: CorporateAction[];
}
let snapshot: Promise<Snapshot> | null = null;
let snapshotVersion = '';
let sample: { today: string; txs: Transaction[]; colors: Record<string, string> } | null = null;
/** Currency-independent results per data set (see buildDashboard's memo); dropped when the data changes. */
const memos = new Map<string, Map<string, unknown>>();

/**
 * The database as of `version` ("<data>|<colour revision>"); read once per version, shared by concurrent requests.
 * When only the colours changed (a Settings edit) the ledger is reused and only the colour store is re-read.
 */
function load(version: string): Promise<Snapshot> {
  if (snapshot && snapshotVersion === version) return snapshot;
  const sameData = snapshot && snapshotVersion.split('|')[0] === version.split('|')[0];
  snapshotVersion = version;
  if (sameData) {
    const previous = snapshot!;
    snapshot = previous.then(async (s) => {
      const store = await readColorStore(db);
      return { ...s, version, colors: resolveColors(store), sectors: sectorOverrides(store) };
    });
  } else {
    memos.delete('db');
    snapshot = read(version);
  }
  // A failed read must not be served again for the same version: let the next request retry.
  const pending = snapshot;
  pending.catch(() => {
    if (snapshot === pending) snapshot = null;
  });
  return pending;
}

async function read(version: string): Promise<Snapshot> {
  const [transactions, docs, cancellations, settings] = await Promise.all([
    db.transactions.toArray(),
    db.documents.toArray(),
    db.cancellations.toArray(),
    readTaxSettings(db),
  ]);
  const counted = transactions.filter((t) => !t.excludedReason);
  const store = await ensureColors(db, transactions);
  return {
    version,
    colors: resolveColors(store),
    sectors: sectorOverrides(store),
    transactions,
    docs,
    cancellations,
    actions: detectCorporateActions(
      docs
        .filter((d) => d.docType === 'OFFSHORE_MONTHLY_STATEMENT' && d.statement?.holdings && !d.ignoredAt)
        .map((d) => d.statement!),
      counted.filter((t) => t.market === 'OFFSHORE'),
      new Set(settings.ignoredCorporateActions),
    ),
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
  setVaultKeys(msg.vault ? { record: msg.vault } : null);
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
    if (msg.type === 'perf') {
      // Options are left out: no weekly price for a contract, and valuing it at its last trade price would last forever.
      const offshore = snap.transactions.filter(
        (t) => !t.excludedReason && t.market === 'OFFSHORE' && t.instrument !== 'OPTION',
      );
      const adjusted = applyCorporateActions(offshore, snap.actions);
      const KIND: Partial<Record<Transaction['type'], PerfTrade['type']>> = {
        BUY: 'BUY',
        SEL: 'SEL',
        REW: 'IN',
        EXC: 'IN',
        EXP: 'OUT',
      };
      const trades = adjusted.transactions.flatMap((t): PerfTrade[] => {
        const type = KIND[t.type];
        if (!type) return [];
        return [
          {
            date: t.tradeDate,
            symbol: t.symbol,
            type,
            units: Number(t.units),
            flowTHB: t.total.thb === null ? null : Number(t.total.thb),
            flowUSD: Number(t.total.ccy),
            price: Number(t.effectivePrice),
          },
        ];
      });
      post({
        type: 'perf',
        id: msg.id,
        trades,
        splits: adjusted.splits.map((s) => ({ symbol: s.symbol, date: s.date, ratio: Number(s.ratio) })),
      });
      return;
    }
    let txs = snap.transactions;
    if (msg.sample) {
      if (sample?.today !== msg.today) {
        const generated = sampleTransactions(msg.today);
        sample = {
          today: msg.today,
          txs: generated,
          colors: resolveColors(assignColors(EMPTY_STORE, tickersOf(generated))),
        };
        memos.delete('sample');
      }
      txs = sample.txs;
    }
    const memoKey = msg.sample ? 'sample' : 'db';
    if (!memos.has(memoKey)) memos.set(memoKey, new Map());
    const built = buildDashboard(
      txs,
      msg.sample ? [] : snap.docs,
      msg.filters,
      msg.today,
      memos.get(memoKey),
      msg.sample ? {} : snap.sectors,
      msg.sample ? undefined : (upTo) => applyCorporateActions(upTo, snap.actions),
    );
    const model = { ...built, colors: msg.sample ? sample!.colors : snap.colors };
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
