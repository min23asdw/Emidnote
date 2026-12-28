import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { ColumnFiltersState } from '@tanstack/react-table';
import { cn } from '@/lib/cn';
import type { TxRow } from '@/export/txRows';
import type { FilterValue } from './filters';

/**
 * One-tap kinds of holding above the table. Each is a preset of the `market` and `instrument` column filters, so it
 * works while those columns are hidden and adds nothing the filter panel cannot already do.
 */
export const QUICK_GROUPS = [
  { key: 'offshore', market: 'OFFSHORE' },
  { key: 'thaiStock', market: 'TH', instrument: 'STOCK' },
  { key: 'fund', market: 'TH', instrument: 'FUND' },
] as const;
export type QuickKey = (typeof QUICK_GROUPS)[number]['key'];
type Group = (typeof QUICK_GROUPS)[number];

const inGroup = (r: Pick<TxRow, 'market' | 'instrument'>, g: Group): boolean =>
  r.market === g.market && (!('instrument' in g) || r.instrument === g.instrument);

const NOT_QUICK = new Set(['market', 'instrument']);
const enumOf = (filters: ColumnFiltersState, id: string): string[] | null => {
  const v = filters.find((f) => f.id === id)?.value as FilterValue | undefined;
  return v?.kind === 'enum' && v.values.length > 0 ? v.values : null;
};

/** The group the current filters are exactly, or null (no market/instrument filter, or one set in the panel). */
export function activeQuick(filters: ColumnFiltersState): QuickKey | null {
  const market = enumOf(filters, 'market');
  const instrument = enumOf(filters, 'instrument');
  return (
    QUICK_GROUPS.find(
      (g) =>
        market?.length === 1 &&
        market[0] === g.market &&
        ('instrument' in g ? instrument?.length === 1 && instrument[0] === g.instrument : instrument === null),
    )?.key ?? null
  );
}

/** Filters with the market/instrument part replaced by the group's (or cleared for null); other filters stay. */
export function withQuick(filters: ColumnFiltersState, key: QuickKey | null): ColumnFiltersState {
  const rest = filters.filter((f) => !NOT_QUICK.has(f.id));
  const g = QUICK_GROUPS.find((x) => x.key === key);
  if (!g) return rest;
  const enumFilter = (id: string, value: string): ColumnFiltersState[number] => ({
    id,
    value: { kind: 'enum', values: [value] } satisfies FilterValue,
  });
  return [...rest, enumFilter('market', g.market), ...('instrument' in g ? [enumFilter('instrument', g.instrument)] : [])];
}

interface QuickFilterProps {
  /** Rows in scope (before filters), to count each group. */
  rows: readonly TxRow[];
  filters: ColumnFiltersState;
  setFilters(f: ColumnFiltersState): void;
}

/** "All · Foreign stocks · Thai stocks · Funds". Hidden unless the ledger holds at least two kinds. */
export function QuickFilter({ rows, filters, setFilters }: QuickFilterProps) {
  const { t } = useTranslation();
  const counts = useMemo(() => {
    const c = new Map<QuickKey, number>();
    for (const r of rows) for (const g of QUICK_GROUPS) if (inGroup(r, g)) c.set(g.key, (c.get(g.key) ?? 0) + 1);
    return c;
  }, [rows]);
  const present = QUICK_GROUPS.filter((g) => (counts.get(g.key) ?? 0) > 0);
  if (present.length < 2) return null;
  const active = activeQuick(filters);
  const chip = (key: QuickKey | null, label: string, count?: number) => {
    const on = active === key;
    return (
      <button
        key={key ?? 'all'}
        type="button"
        aria-pressed={on}
        className={cn(
          'min-h-9 rounded-full border px-3 text-sm',
          on ? 'border-primary bg-primary/12 font-medium text-primary' : 'hover:bg-muted',
        )}
        onClick={() => setFilters(withQuick(filters, key))}
        data-testid={`quick-${key ?? 'all'}`}
      >
        {label}
        {count !== undefined && <span className="num ml-1 text-xs text-muted-foreground">{count.toLocaleString()}</span>}
      </button>
    );
  };
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('tx.quick.label')} data-testid="quick-filter">
      {chip(null, t('tx.quick.all'))}
      {present.map((g) => chip(g.key, t(`tx.quick.${g.key}`), counts.get(g.key)))}
    </div>
  );
}
