import { createContext, useContext, useEffect, useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { DEMO_DB_NAME, getDb } from '@/db/dexie';
import type { Transaction } from '@/domain/types';
import { indexBySymbol, splitAdjustment, type SplitAdjustment, type StockSplit } from '@/domain/stockSplits';
import type { TxRow } from '@/export/txRows';
import { readAllSplits } from './splitStore';

const NONE: ReadonlyMap<string, StockSplit[]> = new Map();
const SplitsContext = createContext<ReadonlyMap<string, StockSplit[]>>(NONE);

/** Wraps the list and its detail sheet, so each cell reads the splits without its own query. */
export const StockSplitsProvider = SplitsContext.Provider;

/** One fetch at a time for the whole app (React may mount the list twice). */
let inflight: Promise<unknown> | null = null;

/**
 * Every split to show, by symbol: the user's entries and Massive's, kept live. With the user's consent and Massive
 * key, opening the list refreshes Massive's at most once a New York day (the fetcher loads only then).
 */
export function useStockSplitsIndex(
  transactions: readonly Transaction[] | undefined,
): ReadonlyMap<string, StockSplit[]> {
  const splits = useLiveQuery(() => readAllSplits(getDb()), [], [] as StockSplit[]);
  useEffect(() => {
    const db = getDb();
    if (!transactions?.length || db.name === DEMO_DB_NAME || inflight) return;
    // A failed refresh keeps what is stored and is tried on the next visit; there is nothing to show the user.
    inflight = import('@/features/experimental/massiveSplits')
      .then((m) => m.refreshSplits(db, transactions))
      .catch(() => 'failed')
      .finally(() => {
        inflight = null;
      });
  }, [transactions]);
  return useMemo(() => indexBySymbol(splits), [splits]);
}

export const useSymbolSplits = (symbol: string): StockSplit[] => useContext(SplitsContext).get(symbol) ?? [];

/** The row in today's shares, for stock rows a later split changed; null otherwise. */
export function useRowSplit(row: TxRow): SplitAdjustment | null {
  const splits = useContext(SplitsContext).get(row.symbol);
  return useMemo(
    () =>
      row.instrument === 'STOCK' && splits
        ? splitAdjustment(splits, row.tradeDate, row.effectivePrice, row.units)
        : null,
    [splits, row.instrument, row.tradeDate, row.effectivePrice, row.units],
  );
}
