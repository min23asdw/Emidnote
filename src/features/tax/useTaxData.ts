import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb, type EmidDB } from '@/db/dexie';
import { vaultKeys } from '@/db/vault';
import type { DecStr, ISODate } from '@/domain/types';
import { todayBangkok } from '@/domain/tax/w8ben';
import type { CashMovement, Dividend, TaxSettings, TaxYear, ThaiDividend } from '@/domain/tax/types';
import type { TaxFromWorker, TaxPackRequest, TaxToWorker, TaxView } from '@/workers/taxProtocol';
import { readFxByDate, readTaxRecords, readTaxSettings } from './taxStore';
import { readDataRev } from '@/db/dataRev';
import { useTaxSession } from './taxSession';

/** The user's own tax records: small, read on the main thread. Transactions and statements stay in the worker. */
export interface TaxRaw {
  movements: CashMovement[];
  dividends: Dividend[];
  thaiDividends: ThaiDividend[];
  taxYears: TaxYear[];
  settings: TaxSettings;
  fx: Map<ISODate, DecStr>;
  /** Stored rows that failed validation and were left out. */
  rejected: number;
}

/** Movements the user recorded plus those read from deposit statements (M9), by date. */
export const listedMovements = (d: TaxData): CashMovement[] =>
  [...d.raw.movements, ...d.model.depositMovements].sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
  );

export interface TaxData {
  raw: TaxRaw;
  model: TaxView;
  today: ISODate;
  /** M7: the exact request this model came from, so the tax pack is built from the same input. */
  source: Omit<TaxToWorker, 'id' | 'pack'>;
}

type Shown = { raw: TaxRaw; model: TaxView; source: TaxData['source'] };
/**
 * The last model any page received. A page that mounts later (Sales and cost on the Transactions page, a sale's
 * detail) shows it at once while its own request runs, instead of a placeholder (performance: ~350 ms at 2,000 rows).
 * Once this page's own reading is in, reused only if it is the same data version; lives only in this tab's memory
 * (locking the vault reloads the tab).
 */
let lastShown: Shown | null = null;

let worker: Worker | null = null;
let nextId = 0;
const pending = new Map<number, (m: TaxFromWorker) => void>();

function ask(req: Omit<TaxToWorker, 'id'>): Promise<TaxFromWorker> {
  worker ??= (() => {
    const w = new Worker(new URL('../../workers/tax.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<TaxFromWorker>) => {
      pending.get(e.data.id)?.(e.data);
      pending.delete(e.data.id);
    };
    // A crashed worker (e.g. out of memory on a huge pack) would leave every request waiting forever (review):
    // answer them all with an error and start a fresh worker next time.
    w.onerror = (e) => {
      e.preventDefault();
      w.terminate();
      if (worker === w) worker = null;
      for (const [id, resolve] of pending) resolve({ id, type: 'error', message: 'worker crashed' });
      pending.clear();
    };
    return w;
  })();
  const id = ++nextId;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    worker!.postMessage({ ...req, id, vault: vaultKeys()?.record ?? null } satisfies TaxToWorker);
  });
}

interface RawRead {
  raw: TaxRaw;
  db: string;
  version: string;
}

async function readRaw(db: EmidDB): Promise<RawRead> {
  const [records, settings, fx, counts] = await Promise.all([
    readTaxRecords(db),
    readTaxSettings(db),
    readFxByDate(db),
    // Every import, Review decision and edit changes one of these.
    Promise.all([
      db.transactions.count(),
      db.documents.count(),
      db.audit.count(),
      db.cancellations.count(),
      readDataRev(db),
    ]),
  ]);
  // The database's name is part of the version: demo and real data never pass for each other (tour).
  return {
    raw: { ...records, settings, fx } satisfies TaxRaw,
    db: db.name,
    version: `${db.name}|${counts.join(':')}`,
  };
}

function sourceOf(raw: RawRead, draftTwoYear: boolean, today: ISODate): TaxData['source'] {
  const { movements, dividends, thaiDividends, taxYears, settings, fx } = raw.raw;
  return {
    db: raw.db,
    version: raw.version,
    input: { movements, dividends, thaiDividends, taxYears, settings, fxByDate: fx, draftTwoYear, today },
  };
}

/**
 * Runs the engine ahead of time (the tour, before its Sales and Tax stops: user feedback, the switch lagged) and keeps
 * the model as the last one shown, so the page draws it at once. The page's own reading still replaces it.
 */
export async function prefetchTaxModel(db: EmidDB): Promise<void> {
  const raw = await readRaw(db);
  const source = sourceOf(raw, useTaxSession.getState().draftTwoYear, todayBangkok());
  const r = await ask(source);
  if (r.type === 'model') lastShown = { raw: raw.raw, model: r.model, source };
}

/**
 * Everything the Tax page needs. The engine runs in a worker (performance audit): the page reads its small records
 * plus a cheap signature of the ledger tables, and the worker re-reads transactions only when that signature changes.
 * While a new model is on its way the previous one stays on screen, so a save never blanks the page.
 *
 * `reuseLast`: show the last model any page received at once, before this page's own reading (~0.4 s at 2,000 rows)
 * says whether anything changed; the fresh one replaces it. For read-only views (Sales and cost, a sale's detail);
 * the Tax page decides which steps start folded from its first model, so it waits for one that is known current.
 */
export function useTaxData({ reuseLast = false }: { reuseLast?: boolean } = {}): TaxData | undefined {
  const raw = useLiveQuery(() => readRaw(getDb()));
  const draftTwoYear = useTaxSession((s) => s.draftTwoYear);
  const today = todayBangkok();
  const [state, setState] = useState<Shown | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    if (!raw) return;
    let current = true;
    const source = sourceOf(raw, draftTwoYear, today);
    void ask(source).then((r) => {
      if (!current) return;
      if (r.type === 'model') {
        lastShown = { raw: raw.raw, model: r.model, source };
        setState(lastShown);
      } else if (r.type === 'error') setFailure(r.message);
    });
    return () => {
      current = false;
    };
  }, [raw, draftTwoYear, today]);

  // Thrown during render so TaxErrorBoundary shows its recovery card (a rejected promise would go unseen).
  if (failure) throw new Error(`tax engine: ${failure}`);
  // Until this page's own reply: the last model shown, if it came from the same documents (or `reuseLast`).
  const last = lastShown;
  const reusable =
    last?.source.input.draftTwoYear === draftTwoYear && (raw ? last.source.version === raw.version : reuseLast);
  const shown = state ?? (reusable ? last : null);
  return shown ? { raw: shown.raw, model: shown.model, source: shown.source, today } : undefined;
}

/** M7: the tax pack (PDF or Excel) of one year, built in the worker from the same request as the model on screen. */
export async function requestTaxPack(
  data: TaxData,
  pack: TaxPackRequest,
): Promise<{ file: ArrayBuffer; name: string; mime: string }> {
  const r = await ask({ ...data.source, pack });
  if (r.type === 'pack') return r;
  throw new Error(r.type === 'error' ? r.message : 'tax pack: unexpected reply');
}
