import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { ColumnFiltersState, Table } from '@tanstack/react-table';
import { columnByKey, TX_COLUMNS } from '@/export/columns';
import type { TxRow } from '@/export/txRows';
import { cn } from '@/lib/cn';
import { emptyFilter, isEmptyFilter, type FilterValue } from './filters';

interface FilterPanelProps {
  table: Table<TxRow>;
  base: readonly TxRow[];
  filters: ColumnFiltersState;
  setFilters(f: ColumnFiltersState): void;
}

const input = 'h-11 w-full min-w-0 rounded-xl border bg-background px-3 text-sm';

/** Per-column filters (spec §8: text / enum / range / date range) for the columns on screen. */
export function FilterPanel({ table, base, filters, setFilters }: FilterPanelProps) {
  const { t } = useTranslation();
  const visible = table.getVisibleLeafColumns().map((c) => c.id);
  const columns = TX_COLUMNS.filter((c) => visible.includes(c.key) && c.key !== 'month');
  const options = useMemo(() => {
    const out = new Map<string, string[]>();
    for (const c of TX_COLUMNS.filter((x) => x.kind === 'enum')) {
      out.set(c.key, [...new Set(base.map((r) => String(r[c.key] ?? '')))].filter(Boolean).sort());
    }
    return out;
  }, [base]);

  const value = (key: string): FilterValue =>
    (filters.find((f) => f.id === key)?.value as FilterValue | undefined) ??
    emptyFilter(columnByKey.get(key as keyof TxRow)!.kind);
  const set = (key: string, v: FilterValue) =>
    setFilters([...filters.filter((f) => f.id !== key), ...(isEmptyFilter(v) ? [] : [{ id: key, value: v }])]);

  return (
    <div className="space-y-3" data-testid="filter-panel">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {columns.map((c) => {
          const v = value(c.key);
          const label = t(`tx.col.${c.key}`);
          return (
            <fieldset key={c.key} className="min-w-0 space-y-1" data-testid={`filter-${c.key}`}>
              <legend className="text-xs font-medium text-muted-foreground">{label}</legend>
              {v.kind === 'text' && (
                <input
                  className={input}
                  value={v.q}
                  aria-label={label}
                  placeholder={t('tx.filter.contains')}
                  onChange={(e) => set(c.key, { kind: 'text', q: e.target.value })}
                />
              )}
              {v.kind === 'enum' && (
                <div className="flex flex-wrap gap-1">
                  {(options.get(c.key) ?? []).map((o) => {
                    const on = v.values.includes(o);
                    return (
                      <button
                        key={o}
                        type="button"
                        aria-pressed={on}
                        className={cn(
                          'min-h-9 rounded-full border px-3 text-xs',
                          on ? 'border-primary bg-primary/12 font-medium text-primary' : 'hover:bg-muted',
                        )}
                        onClick={() =>
                          set(c.key, { kind: 'enum', values: on ? v.values.filter((x) => x !== o) : [...v.values, o] })
                        }
                      >
                        {c.key === 'check' ? t(`tx.check.${o}`) : o}
                      </button>
                    );
                  })}
                </div>
              )}
              {v.kind === 'num' && (
                <div className="flex items-center gap-1">
                  <input
                    className={input}
                    inputMode="decimal"
                    aria-label={`${label} ${t('tx.filter.min')}`}
                    placeholder={t('tx.filter.min')}
                    value={v.min ?? ''}
                    onChange={(e) => set(c.key, { ...v, min: e.target.value })}
                  />
                  <span aria-hidden>–</span>
                  <input
                    className={input}
                    inputMode="decimal"
                    aria-label={`${label} ${t('tx.filter.max')}`}
                    placeholder={t('tx.filter.max')}
                    value={v.max ?? ''}
                    onChange={(e) => set(c.key, { ...v, max: e.target.value })}
                  />
                </div>
              )}
              {v.kind === 'date' && (
                <div className="flex items-center gap-1">
                  <input
                    type="date"
                    className={input}
                    aria-label={`${label} ${t('tx.filter.from')}`}
                    value={v.from ?? ''}
                    onChange={(e) => set(c.key, { ...v, from: e.target.value })}
                  />
                  <span aria-hidden>–</span>
                  <input
                    type="date"
                    className={input}
                    aria-label={`${label} ${t('tx.filter.to')}`}
                    value={v.to ?? ''}
                    onChange={(e) => set(c.key, { ...v, to: e.target.value })}
                  />
                </div>
              )}
            </fieldset>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">{t('tx.filter.hiddenHint')}</p>
    </div>
  );
}
