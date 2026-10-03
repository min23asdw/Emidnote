import { useTranslation } from 'react-i18next';
import type { Table } from '@tanstack/react-table';
import { ArrowDown, ArrowUp, Pin, PinOff } from 'lucide-react';
import type { TxRow } from '@/export/txRows';
import { Button } from '@/components/ui/button';
import { useTablePrefs } from './tablePrefs';

/** Column visibility, order and pinning (spec §8). Reordering uses buttons, so it works by keyboard and touch. */
export function ColumnsPanel({ table }: { table: Table<TxRow> }) {
  const { t } = useTranslation();
  const { order, set, reset } = useTablePrefs();
  const move = (id: string, by: -1 | 1) => {
    const i = order.indexOf(id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= order.length) return;
    const next = [...order];
    [next[i], next[j]] = [next[j]!, next[i]!];
    set({ order: next });
  };

  return (
    <div className="space-y-2" data-testid="columns-panel">
      <ul className="divide-y rounded-xl border">
        {order.map((id, i) => {
          const col = table.getColumn(id);
          if (!col) return null;
          const label = t(`tx.col.${id}`);
          const pinned = col.getIsPinned() === 'left';
          return (
            <li key={id} className="flex items-center gap-2 px-2 py-1">
              <label className="flex min-h-11 flex-1 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={col.getIsVisible()}
                  onChange={col.getToggleVisibilityHandler()}
                  data-testid={`col-visible-${id}`}
                />
                {label}
              </label>
              <Button
                size="sm"
                variant="ghost"
                aria-label={`${pinned ? t('tx.columns.unpin') : t('tx.columns.pin')}: ${label}`}
                aria-pressed={pinned}
                onClick={() => col.pin(pinned ? false : 'left')}
              >
                {pinned ? <PinOff className="size-4" aria-hidden /> : <Pin className="size-4" aria-hidden />}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                aria-label={`${t('tx.columns.up')}: ${label}`}
                disabled={i === 0}
                onClick={() => move(id, -1)}
              >
                <ArrowUp className="size-4" aria-hidden />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                aria-label={`${t('tx.columns.down')}: ${label}`}
                disabled={i === order.length - 1}
                onClick={() => move(id, 1)}
              >
                <ArrowDown className="size-4" aria-hidden />
              </Button>
            </li>
          );
        })}
      </ul>
      <Button variant="secondary" size="sm" onClick={reset}>
        {t('tx.columns.reset')}
      </Button>
    </div>
  );
}
