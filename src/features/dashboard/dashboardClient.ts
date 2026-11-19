import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getRealDb, type EmidDB } from '@/db/dexie';
import { readDataRev } from '@/db/dataRev';
import { hashString } from '@/lib/hash';
import { vaultKeys } from '@/db/vault';
import type { ISODate } from '@/domain/types';
import type { DashFromWorker, DashToWorker, LedgerStats, ModelSection } from '@/workers/dashboardProtocol';
import { dbVersion, sameData } from '@/workers/dashVersion';
import type { DashboardModel, DashFilters } from './model';

type Request = DashToWorker extends infer M ? (M extends { id: number } ? Omit<M, 'id'> : never) : never;

let worker: Worker | null = null;
let nextId = 0;
const pending = new Map<number, (m: DashFromWorker) => void>();

function getWorker(): Worker {
  if (!worker) {
    const w = new Worker(new URL('../../workers/dashboard.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<DashFromWorker>) => {
      pending.get(e.data.id)?.(e.data);
      pending.delete(e.data.id);
    };
    // A worker that crashes or fails to load would leave every request waiting forever: answer them all with an
    // error and start a fresh worker on the next request (same as the tax worker client).
    w.onerror = (e) => {
      e.preventDefault();
      w.terminate();
      if (worker === w) worker = null;
      for (const [id, resolve] of pending) resolve({ id, type: 'error', message: 'worker crashed' });
      pending.clear();
    };
    worker = w;
  }
  return worker;
}

/** One request to the shared dashboard worker. */
export function ask(req: Request): Promise<DashFromWorker> {
  const id = ++nextId;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    getWorker().postMessage({ ...req, id, vault: vaultKeys()?.record ?? null } as DashToWorker);
  });
}

/**
 * A cheap live signature of the database: row counts, plus the audit log (every Review decision and edit adds an
 * entry). When it changes the worker re-reads IndexedDB; otherwise it reuses what it read last time.
 */
export function useDbVersion(): string | undefined {
  return useLiveQuery(async () => {
    // The dashboard worker reads the user's database; the nav badge must not follow a page on demo data (tour).
    const db = getRealDb();
    const counts = await Promise.all([
      db.documents.count(),
      db.documents.where('parseStatus').equals('needs_review').count(),
      db.transactions.count(),
      db.cancellations.count(),
      db.audit.count(),
      // Dividends entered on the Tax page feed the Dashboard's dividend charts.
      db.dividends.count(),
      // M9: a re-read statement replaces a document (counts unchanged); corporate actions turned off change the ledger.
      readDataRev(db),
      ignoredActionsSignature(db),
    ]);
    // The yearly, cash-flow and remittance charts read the Tax page's records and settings: their own part, so a
    // Tax page autosave re-reads only those (see dashVersion.ts).
    const tax = await taxSignature(db);
    const colorRev = ((await db.kv.get('tickerColors'))?.value as { rev?: number } | undefined)?.rev ?? 0;
    return dbVersion(counts.join(':'), tax, colorRev);
  });
}

/**
 * The version for consumers that need only the ledger (nav badge, Experimental trades): it changes only with the
 * data part, so a Tax page or colour edit does not re-run them. Still a full version, for the worker request.
 */
export function useDataVersion(): string | undefined {
  const version = useDbVersion();
  const [kept, setKept] = useState<string | undefined>(undefined);
  // Adjusting state while rendering (React's "storing information from previous renders" pattern).
  if (version !== undefined && (kept === undefined || !sameData(kept, version))) {
    setKept(version);
    return version;
  }
  return kept;
}

export interface DashboardState {
  model: DashboardModel;
  stats: LedgerStats;
  hasThai: boolean;
}

/**
 * The Dashboard model, computed in the worker. Sections whose hash did not change keep their previous object, so
 * the charts drawing them are not redrawn (e.g. switching THB/USD leaves the FX, fee and DCA charts alone).
 */
export function useDashboardModel(filters: DashFilters, sample: boolean, today: ISODate): DashboardState | null {
  const version = useDbVersion();
  const [state, setState] = useState<DashboardState | null>(null);
  const prev = useRef<{ model: DashboardModel; hashes: Partial<Record<ModelSection, string>> } | null>(null);

  useEffect(() => {
    if (version === undefined) return;
    let current = true;
    void ask({ type: 'model', version, filters, today, sample }).then((r) => {
      if (!current || r.type !== 'model') return;
      const old = prev.current;
      const model = { ...r.model } as Record<string, unknown>;
      if (old) {
        for (const [k, h] of Object.entries(r.hashes)) {
          if (old.hashes[k as ModelSection] === h) model[k] = old.model[k as keyof DashboardModel];
        }
      }
      prev.current = { model: model as unknown as DashboardModel, hashes: r.hashes };
      (globalThis as { __dashMs?: unknown[] }).__dashMs?.push(r.ms);
      setState({ model: model as unknown as DashboardModel, stats: r.stats, hasThai: r.hasThai });
    });
    return () => {
      current = false;
    };
  }, [version, filters, sample, today]);

  return state;
}

/** The corporate actions the user turned off, as one short string (the kv record is small; no zod on first paint). */
async function ignoredActionsSignature(db: EmidDB): Promise<string> {
  const v = (await db.kv.get('tax.settings'))?.value as { ignoredCorporateActions?: unknown } | undefined;
  const list = Array.isArray(v?.ignoredCorporateActions) ? (v.ignoredCorporateActions as unknown[]) : [];
  return hashString(list.map(String).sort().join(','));
}

/** Cash movements, tax years, stored BOT rates and the tax settings, as one short string (all small tables). */
async function taxSignature(db: EmidDB): Promise<string> {
  const [settings, cash, years, fx] = await Promise.all([
    db.kv.get('tax.settings'),
    db.cash.toArray(),
    db.taxYears.toArray(),
    db.fx.count(),
  ]);
  return hashString(JSON.stringify([settings?.value ?? null, cash, years, fx]));
}
