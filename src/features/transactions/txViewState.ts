import type { ColumnFiltersState } from '@tanstack/react-table';
import { TX_COLUMNS } from '@/export/columns';
import type { FilterValue } from './filters';

/** The search box and column filters survive leaving the page for another tab of the app, but not the browser tab. */
export const TX_VIEW_KEY = 'emidnote.txView.v1';

export interface TxView {
  search: string;
  filters: ColumnFiltersState;
}

const COLUMN_IDS: ReadonlySet<string> = new Set(TX_COLUMNS.map((c) => c.key));

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const optString = (v: unknown): boolean => v === undefined || typeof v === 'string';

function isFilterValue(v: unknown): v is FilterValue {
  if (!isRecord(v)) return false;
  switch (v.kind) {
    case 'text':
      return typeof v.q === 'string';
    case 'enum':
      return Array.isArray(v.values) && v.values.every((x) => typeof x === 'string');
    case 'num':
      return optString(v.min) && optString(v.max);
    case 'date':
      return optString(v.from) && optString(v.to);
    default:
      return false;
  }
}

function parseFilters(raw: unknown): ColumnFiltersState {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((f): ColumnFiltersState =>
    isRecord(f) && typeof f.id === 'string' && COLUMN_IDS.has(f.id) && isFilterValue(f.value)
      ? [{ id: f.id, value: f.value }]
      : [],
  );
}

/** What was kept for this browser tab; anything unreadable or out of shape is ignored. */
export function loadTxView(): TxView {
  try {
    const raw = JSON.parse(globalThis.sessionStorage?.getItem(TX_VIEW_KEY) ?? 'null') as unknown;
    if (!isRecord(raw)) return { search: '', filters: [] };
    return { search: typeof raw.search === 'string' ? raw.search : '', filters: parseFilters(raw.filters) };
  } catch {
    return { search: '', filters: [] };
  }
}

export function saveTxView(search: string, filters: ColumnFiltersState): void {
  try {
    if (!search && filters.length === 0) globalThis.sessionStorage?.removeItem(TX_VIEW_KEY);
    else globalThis.sessionStorage?.setItem(TX_VIEW_KEY, JSON.stringify({ search, filters }));
  } catch {
    // Storage unavailable: the view just isn't remembered.
  }
}
