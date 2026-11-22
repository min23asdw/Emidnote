import { create } from 'zustand';
import type {
  ColumnOrderState,
  ColumnPinningState,
  ColumnSizingState,
  SortingState,
  VisibilityState,
} from '@tanstack/react-table';
import { readPref, writePref } from '@/lib/safeStorage';
import { TX_COLUMNS } from '@/export/columns';

export type Density = 'compact' | 'comfortable';
export type GroupBy = 'none' | 'symbol' | 'month' | 'type' | 'fileName';

/** Per-viewer table layout (spec §8), kept in localStorage as a convenience; filters and search are not kept. */
interface TablePrefs {
  visibility: VisibilityState;
  order: ColumnOrderState;
  pinning: ColumnPinningState;
  sorting: SortingState;
  density: Density;
  groupBy: GroupBy;
  showExcluded: boolean;
  /** Widths the user dragged; every other column is auto-fitted to its content. */
  sizing: ColumnSizingState;
}

interface TablePrefsStore extends TablePrefs {
  set(patch: Partial<TablePrefs>): void;
  reset(): void;
}

const KEY = 'emidnote.txTable.v1';

export const DEFAULT_PREFS: TablePrefs = {
  visibility: Object.fromEntries(TX_COLUMNS.filter((c) => c.hidden).map((c) => [c.key, false])),
  order: TX_COLUMNS.map((c) => c.key),
  pinning: { left: ['tradeDate', 'symbol'] },
  sorting: [{ id: 'tradeDate', desc: true }],
  density: 'compact',
  groupBy: 'none',
  showExcluded: false,
  sizing: {},
};

function load(): TablePrefs {
  const saved = readPref<Partial<TablePrefs>>(KEY, {});
  const known = new Set(TX_COLUMNS.map((c) => c.key as string));
  // Columns added in a later version are appended, removed ones dropped.
  const order = (saved.order ?? DEFAULT_PREFS.order).filter((k) => known.has(k));
  for (const c of TX_COLUMNS) if (!order.includes(c.key)) order.push(c.key);
  // A table saved by the old three-state sort may have no sort at all; fall back to newest first.
  const sorting = saved.sorting && saved.sorting.length > 0 ? saved.sorting : DEFAULT_PREFS.sorting;
  return { ...DEFAULT_PREFS, ...saved, order, sorting };
}

export const useTablePrefs = create<TablePrefsStore>((set, get) => ({
  ...load(),
  set: (patch) => {
    set(patch);
    const { set: _s, reset: _r, ...prefs } = get();
    writePref(KEY, prefs);
  },
  reset: () => {
    set(DEFAULT_PREFS);
    writePref(KEY, DEFAULT_PREFS);
  },
}));
