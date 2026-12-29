/// <reference lib="webworker" />
import { openDb } from '@/db/dexie';
import { setVaultKeys } from '@/db/vault';
import type { InvoiceCancellation, SourceDocument, Transaction } from '@/domain/types';
import { applyCorporateActions, detectCorporateActions, type CorporateAction } from '@/domain/corporateActions';
import { readFxByDate, readTaxRecords, readTaxSettings } from '@/features/tax/taxStore';
import type { Dividend } from '@/domain/tax/types';
import { cachedTaxDigest, dashboardTaxDigest, type TaxRecordsInput } from './dashboardTax';
import { buildDashboard, type DashboardModel } from '@/features/dashboard/model';
import type { MarketPrices, MarketSeries } from '@/features/dashboard/pnlModel';
import { exchangeParam, seriesKey } from '@/features/experimental/priceKey';
import { readSeriesMany } from '@/features/experimental/priceStore';
import { sampleDividends, sampleMarket, sampleTransactions } from '@/features/dashboard/sample';
import { sampleStatements, type SampleStatement } from '@/features/dashboard/sampleStatements';
import { perfTradesOf } from '@/features/experimental/perfTrades';
import { buildReviewItems, countBySeverity } from '@/review/items';
import { pendingSplitQuestions } from '@/features/import/pendingSplits';
import { readAllSplits } from '@/features/transactions/splitStore';
import { splitsInEffect } from '@/domain/stockSplits';
import { todayBangkok } from '@/domain/tax/w8ben';
import { hashString } from '@/lib/hash';
import { ensureColors, readColorStore, sectorOverrides, tickersOf } from '@/features/colors/colorStore';
import { assignColors, EMPTY_STORE, resolveColors, type SectorKey } from '@/features/colors/tickerColors';
import type { DashFromWorker, DashToWorker, LedgerStats, ModelSection } from './dashboardProtocol';
import { reloadKind, sameData } from './dashVersion';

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
  /** The Tax page's dividend records, for the Dashboard's dividend charts. */
  dividends: Dividend[];
  /** The Tax page's records and settings, for the yearly, cash-flow and remittance charts. */
  tax: TaxRecordsInput;
}
let snapshot: Promise<Snapshot> | null = null;
let snapshotVersion = '';
let sample: {
  today: string;
  txs: Transaction[];
  dividends: Dividend[];
  /** Month-end statements, so the balance sheet has its months. */
  docs: SampleStatement[];
  market: MarketPrices;
  colors: Record<string, string>;
} | null = null;
/** Currency-independent results per data set (see buildDashboard's memo); dropped when the data changes. */
const memos = new Map<string, Map<string, unknown>>();

/** The Tax page's records and settings (small tables), as the yearly, cash-flow and remittance charts read them. */
async function readTax(): Promise<TaxRecordsInput> {
  const [settings, records, fxByDate] = await Promise.all([readTaxSettings(db), readTaxRecords(db), readFxByDate(db)]);
  return {
    movements: records.movements,
    dividends: records.dividends,
    thaiDividends: records.thaiDividends,
    taxYears: records.taxYears,
    settings,
    fxByDate,
  };
}

/**
 * The database as of `version` ("<data>|<tax>|<colours>", see dashVersion.ts); read once per version, shared by
 * concurrent requests. Only the changed part is re-read: a colour edit re-reads the colour store, a Tax page edit
 * (tax year, settings) the tax tables; the ledger and the memos built from it are kept. `dataOnly` requests (nav
 * badge, Experimental ledger) are served from any snapshot with the same data part.
 */
function load(version: string, dataOnly = false): Promise<Snapshot> {
  if (snapshot && (snapshotVersion === version || (dataOnly && sameData(snapshotVersion, version)))) return snapshot;
  const kind = snapshot ? reloadKind(snapshotVersion, version) : 'all';
  snapshotVersion = version;
  if (kind === 'all') {
    memos.delete('db');
    snapshot = read(version);
  } else {
    const previous = snapshot!;
    snapshot = previous.then(async (s) => {
      const [store, tax] = await Promise.all([readColorStore(db), kind === 'tax' ? readTax() : s.tax]);
      return { ...s, version, colors: resolveColors(store), sectors: sectorOverrides(store), tax };
    });
  }
  // A failed read must not be served again for the same version: let the next request retry.
  const pending = snapshot;
  pending.catch(() => {
    if (snapshot === pending) snapshot = null;
  });
  return pending;
}

async function read(version: string): Promise<Snapshot> {
  const [transactions, docs, cancellations, tax] = await Promise.all([
    db.transactions.toArray(),
    db.documents.toArray(),
    db.cancellations.toArray(),
    readTax(),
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
    dividends: tax.dividends,
    tax,
    actions: detectCorporateActions(
      docs
        .filter((d) => d.docType === 'OFFSHORE_MONTHLY_STATEMENT' && d.statement?.holdings && !d.ignoredAt)
        .map((d) => d.statement!),
      counted.filter((t) => t.market === 'OFFSHORE'),
      new Set(tax.settings.ignoredCorporateActions),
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

/** Cash movements and the tax digest; the tax engine runs only for the offshore market, once per data and day. */
function extraOf(snap: Snapshot, market: Transaction['market'], today: string) {
  if (market !== 'OFFSHORE') return {};
  // Data and tax parts (not the colours): the digest follows both.
  const key = `${snap.version.split('|').slice(0, 2).join('|')}|${today}`;
  const tax = cachedTaxDigest(key, () => dashboardTaxDigest(snap.transactions, snap.docs, snap.tax, today));
  return { movements: snap.tax.movements, tax };
}

// Keys as the Experimental page saves them (twelveData's seriesKey, perfJob's FX_SYMBOL): raw closes, no adjustment.
const rawKey = (symbol: string) => seriesKey(symbol, 'none');
const FX_KEY = rawKey('USD/THB');

/**
 * The raw weekly closes the Experimental page saved, for every offshore symbol traded or on a statement (the ticker
 * a position ends up under can differ from the one on the notes). Read on every build: the page may have fetched
 * new ones since. Nothing saved gives undefined, and the Dashboard keeps its offline prices.
 */
async function marketPrices(snap: Snapshot): Promise<MarketPrices | undefined> {
  const symbols = new Set<string>();
  // The exchange of a ticker's newest trade: its series was fetched under that exchange (else ticker alone).
  const exchange = new Map<string, { date: string; ex: string }>();
  for (const t of snap.transactions) {
    if (t.market !== 'OFFSHORE' || !t.symbol) continue;
    symbols.add(t.symbol);
    const ex = exchangeParam(t.exchangeMic);
    if (ex && t.tradeDate >= (exchange.get(t.symbol)?.date ?? '')) exchange.set(t.symbol, { date: t.tradeDate, ex });
  }
  for (const d of snap.docs) for (const h of d.statement?.holdings ?? []) symbols.add(h.symbol);
  if (symbols.size === 0) return undefined;
  const list = [...symbols];
  const exKey = (s: string) => seriesKey(s, 'none', exchange.get(s)?.ex);
  const rows = await readSeriesMany([...list.map(exKey), ...list.map(rawKey), FX_KEY]);
  const usable = (r: (typeof rows)[number]): MarketSeries | undefined =>
    r && !r.missing && r.rows.length > 0 ? { rows: r.rows, fetchedOn: r.fetchedOn } : undefined;
  const stocks: Record<string, MarketSeries> = {};
  list.forEach((s, i) => {
    const u = usable(rows[i]) ?? usable(rows[list.length + i]);
    if (u) stocks[s] = u;
  });
  if (Object.keys(stocks).length === 0) return undefined;
  const fx = usable(rows[list.length * 2]);
  return fx ? { stocks, fx } : { stocks };
}

self.onmessage = async (e: MessageEvent<DashToWorker>) => {
  const msg = e.data;
  setVaultKeys(msg.vault ? { record: msg.vault } : null);
  try {
    const t0 = performance.now();
    const snap = await load(msg.version, msg.type === 'decide' || msg.type === 'perf');
    const t1 = performance.now();
    if (msg.type === 'decide') {
      // The nav badge can wait: let a Dashboard request waiting on the same read go first.
      await new Promise((r) => setTimeout(r, 0));
      const items = buildReviewItems({
        docs: snap.docs,
        transactions: snap.transactions,
        cancellations: snap.cancellations,
      });
      // Split questions still open: they count toward the nav badge and have their own Dashboard banner.
      const known = splitsInEffect(await readAllSplits(db), todayBangkok());
      const splits = pendingSplitQuestions(
        snap.docs,
        snap.transactions,
        snap.tax.settings.ignoredCorporateActions,
        known,
      );
      post({ type: 'decide', id: msg.id, count: countBySeverity(items).decide, splits: splits.length });
      return;
    }
    if (msg.type === 'perf') {
      // Options are left out: no weekly price for a contract, and valuing it at its last trade price would last forever.
      const offshore = snap.transactions.filter(
        (t) => !t.excludedReason && t.market === 'OFFSHORE' && t.instrument !== 'OPTION',
      );
      const adjusted = applyCorporateActions(offshore, snap.actions);
      const trades = perfTradesOf(adjusted.transactions);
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
        const dividends = sampleDividends(msg.today, generated);
        sample = {
          today: msg.today,
          txs: generated,
          dividends,
          docs: sampleStatements(msg.today, generated, dividends),
          market: sampleMarket(msg.today, generated),
          colors: resolveColors(assignColors(EMPTY_STORE, tickersOf(generated))),
        };
        memos.delete('sample');
      }
      txs = sample.txs;
    }
    const memoKey = msg.sample ? 'sample' : 'db';
    const market =
      msg.filters.market !== 'OFFSHORE' ? undefined : msg.sample ? sample!.market : await marketPrices(snap);
    const extra = {
      ...(msg.sample ? {} : extraOf(snap, msg.filters.market, msg.today)),
      ...(market ? { market } : {}),
    };
    if (!memos.has(memoKey)) memos.set(memoKey, new Map());
    const built = buildDashboard(
      txs,
      msg.sample ? sample!.docs : snap.docs,
      msg.filters,
      msg.today,
      memos.get(memoKey),
      msg.sample ? {} : snap.sectors,
      msg.sample ? undefined : (upTo) => applyCorporateActions(upTo, snap.actions),
      msg.sample ? sample!.dividends : snap.dividends,
      extra,
    );
    // The sample's market closes are made up: the price notes say so instead of naming an API.
    const pnl = msg.sample ? { ...built.pnl, prices: { ...built.pnl.prices, simulated: true as const } } : built.pnl;
    const model = { ...built, pnl, colors: msg.sample ? sample!.colors : snap.colors };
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
