import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  getCoreRowModel,
  getExpandedRowModel,
  getFilteredRowModel,
  getGroupedRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type ColumnFiltersState,
  type ColumnSizingInfoState,
  type ColumnSizingState,
  type ExpandedState,
  type FilterFn,
  type Row,
  type SortingFn,
  type Table,
} from '@tanstack/react-table';
import { TX_COLUMNS } from '@/export/columns';
import type { TxRow } from '@/export/txRows';
import { globalMatch, groupSum, isEmptyFilter, matchesFilter, sortKey, type FilterValue } from './filters';
import { DEFAULT_PREFS, useTablePrefs } from './tablePrefs';
import { canvasMeasure, fitWidths } from './autoWidth';
import { loadTxView, saveTxView } from './txViewState';
import { usePrefs } from '@/app/prefs';

const filterFn: FilterFn<TxRow> = (row, id, value: FilterValue) => matchesFilter(row.getValue(id), value);
filterFn.autoRemove = (v: FilterValue | undefined) => isEmptyFilter(v);

const numericSort: SortingFn<TxRow> = (a, b, id) => sortKey(a.getValue(id)) - sortKey(b.getValue(id));

/** Columns whose group rows show a Σ (spec §8: Σ units, Σ THB): net of buys − sells, fees and tax added up. */
export const SUMMED = new Set(['units', 'grossThb', 'feeThb', 'whtThb', 'totalThb']);

const COLUMNS: ColumnDef<TxRow>[] = TX_COLUMNS.map((c) => ({
  id: c.key,
  accessorKey: c.key,
  size: c.width,
  filterFn,
  sortingFn: c.kind === 'num' ? numericSort : 'basic',
  sortUndefined: 'last',
  enableGrouping: true,
  ...(SUMMED.has(c.key)
    ? {
        aggregationFn: (id: string, leafRows: Row<TxRow>[]) =>
          groupSum(
            leafRows.map((r) => r.original),
            id as keyof TxRow,
          ),
      }
    : { aggregationFn: undefined }),
}));

const IDLE_RESIZE: ColumnSizingInfoState = {
  startOffset: null,
  startSize: null,
  deltaOffset: null,
  deltaPercentage: null,
  isResizingColumn: false,
  columnSizingStart: [],
};

function collectLeaves(rows: Row<TxRow>[], out: TxRow[] = []): TxRow[] {
  for (const r of rows) {
    if (r.getIsGrouped()) collectLeaves(r.subRows, out);
    else out.push(r.original);
  }
  return out;
}

export interface TxTableState {
  table: Table<TxRow>;
  /** Rows after search + "show excluded", before column filters. */
  base: TxRow[];
  /** Leaf rows of the current view (filtered + sorted), for the CSV and the footer. */
  leaves: TxRow[];
  search: string;
  setSearch(q: string): void;
  /** The rows on screen are still for an earlier search; the new one follows in a moment. */
  searching: boolean;
  filters: ColumnFiltersState;
  setFilters(f: ColumnFiltersState): void;
}

/** Where the view starts, e.g. a Dashboard drill-down (`/transactions?date=…` or `?q=…`). */
export interface TxTableInit {
  search?: string;
  filters?: ColumnFiltersState;
}

export function useTxTable(rows: readonly TxRow[], init: TxTableInit = {}): TxTableState {
  const prefs = useTablePrefs();
  // Where the view starts: a drill-down link replaces what this tab last had, whole. Mixing them would keep an old
  // search under a new date filter and hide rows the link was meant to show.
  const drillDown = init.search !== undefined || init.filters !== undefined;
  const [kept] = useState(() => (drillDown ? { search: '', filters: [] } : loadTxView()));
  const [search, setSearch] = useState(init.search ?? kept.search);
  const [filters, setFilters] = useState<ColumnFiltersState>(init.filters ?? kept.filters);
  useEffect(() => saveTxView(search, filters), [search, filters]);
  const [expanded, setExpanded] = useState<ExpandedState>({});

  // The box shows each key at once; filtering every row follows in a render React can drop for the next key.
  const deferredSearch = useDeferredValue(search);
  // Search and the excluded toggle run before TanStack: its global filter would call the matcher once per column.
  const base = useMemo(
    () => rows.filter((r) => (prefs.showExcluded || !r.excludedReason) && globalMatch(r, deferredSearch)),
    [rows, prefs.showExcluded, deferredSearch],
  );
  // Auto-fit every column to all rows (not just the filtered ones, so widths don't jump while filtering).
  const { t } = useTranslation();
  const locale = usePrefs((s) => s.locale);
  const measure = useMemo(() => canvasMeasure(), []);
  const auto = useMemo(() => fitWidths(rows, measure, locale, (k) => t(`tx.${k}`)), [rows, measure, locale, t]);
  const saved = useMemo(() => ({ ...auto, ...prefs.sizing }), [auto, prefs.sizing]);
  // While a column edge is being dragged its width lives here only; it is saved to prefs (localStorage) once, on
  // release. Writing prefs on every mouse move made dragging lag.
  const [draft, setDraft] = useState<ColumnSizingState | null>(null);
  const [sizingInfo, setSizingInfo] = useState<ColumnSizingInfoState>(IDLE_RESIZE);
  const draftRef = useRef<ColumnSizingState | null>(null);
  const resizingRef = useRef(false);
  const sizing = draft ?? saved;
  const commit = (next: ColumnSizingState) => {
    // Keep only what the user dragged; auto-fitted widths are recomputed from the data.
    prefs.set({ sizing: Object.fromEntries(Object.entries(next).filter(([k, v]) => v !== auto[k])) });
    draftRef.current = null;
    setDraft(null);
  };

  const grouping = useMemo(() => (prefs.groupBy === 'none' ? [] : [prefs.groupBy]), [prefs.groupBy]);

  const table = useReactTable<TxRow>({
    data: base,
    columns: COLUMNS,
    getRowId: (r) => r.id,
    state: {
      sorting: prefs.sorting,
      columnFilters: filters,
      columnVisibility: prefs.visibility,
      columnOrder: prefs.order,
      columnPinning: prefs.pinning,
      columnSizing: sizing,
      columnSizingInfo: sizingInfo,
      grouping,
      expanded,
    },
    // Sorting has two states (asc/desc), never "off": the table always says which way it is ordered.
    onSortingChange: (u) => {
      const next = typeof u === 'function' ? u(prefs.sorting) : u;
      prefs.set({ sorting: next.length > 0 ? next : DEFAULT_PREFS.sorting });
    },
    onColumnFiltersChange: (u) => setFilters((f) => (typeof u === 'function' ? u(f) : u)),
    onColumnVisibilityChange: (u) => prefs.set({ visibility: typeof u === 'function' ? u(prefs.visibility) : u }),
    onColumnOrderChange: (u) => prefs.set({ order: typeof u === 'function' ? u(prefs.order) : u }),
    onColumnPinningChange: (u) => prefs.set({ pinning: typeof u === 'function' ? u(prefs.pinning) : u }),
    onColumnSizingChange: (u) => {
      const next = typeof u === 'function' ? u(draftRef.current ?? sizing) : u;
      if (resizingRef.current) {
        draftRef.current = next;
        setDraft(next);
      } else commit(next); // keyboard resize: one step, save at once
    },
    onColumnSizingInfoChange: (u) => {
      const next = typeof u === 'function' ? u(sizingInfo) : u;
      resizingRef.current = !!next.isResizingColumn;
      setSizingInfo(next);
      if (!next.isResizingColumn && draftRef.current) commit(draftRef.current);
    },
    enableColumnResizing: true,
    columnResizeMode: 'onChange',
    defaultColumn: { minSize: 48, maxSize: 800 },
    onExpandedChange: setExpanded,
    groupedColumnMode: false,
    autoResetExpanded: false,
    enableMultiSort: true, // shift-click adds a sort level (spec §8)
    enableSortingRemoval: false,
    enableMultiRemove: false,
    maxMultiSortColCount: 4,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getGroupedRowModel: getGroupedRowModel(),
    getExpandedRowModel: getExpandedRowModel(),
  });

  // Getters of row models are memoised by TanStack, so the identity changes only when the view does.
  const sortedModel = table.getSortedRowModel();
  const leaves = useMemo(() => collectLeaves(sortedModel.rows), [sortedModel]);

  return { table, base, leaves, search, setSearch, searching: search !== deferredSearch, filters, setFilters };
}
