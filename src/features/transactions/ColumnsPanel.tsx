import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { Table } from '@tanstack/react-table';
import { GripVertical, Pin, PinOff } from 'lucide-react';
import type { TxRow } from '@/export/txRows';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { useTablePrefs } from './tablePrefs';
import { dropIndex, moveItem } from './reorder';

interface Drag {
  id: string;
  from: number;
  over: number;
  startY: number;
  dy: number;
  /** Row midpoints and the dragged row's height, measured when the drag started. */
  mids: number[];
  height: number;
}

/** How far a row moves while another row is dragged across it. */
function shiftFor(i: number, drag: Drag | null): number {
  if (!drag || i === drag.from) return 0;
  if (drag.from < i && i <= drag.over) return -drag.height;
  if (drag.over <= i && i < drag.from) return drag.height;
  return 0;
}

/**
 * Column visibility, order and pinning (spec §8). Rows are reordered by dragging the grip (mouse or touch);
 * from the keyboard, focus the grip and press ↑/↓.
 */
export function ColumnsPanel({ table }: { table: Table<TxRow> }) {
  const { t } = useTranslation();
  const { order, set, reset } = useTablePrefs();
  const ids = order.filter((id) => table.getColumn(id));
  const listRef = useRef<HTMLUListElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);

  const commit = (from: number, to: number) => {
    if (from === to) return;
    const moved = moveItem(ids, from, to);
    // Ids without a column (none today) keep their place at the end.
    set({ order: [...moved, ...order.filter((id) => !moved.includes(id))] });
  };

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>, id: string, from: number) => {
    if (e.button !== 0) return;
    const rows = Array.from(listRef.current?.children ?? []) as HTMLElement[];
    const rects = rows.map((r) => r.getBoundingClientRect());
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({
      id,
      from,
      over: from,
      startY: e.clientY,
      dy: 0,
      mids: rects.map((r) => r.top + r.height / 2),
      height: rects[from]?.height ?? 0,
    });
  };
  const onPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    if (!drag) return;
    const dy = e.clientY - drag.startY;
    setDrag({ ...drag, dy, over: dropIndex(drag.mids, drag.from, drag.mids[drag.from]! + dy) });
  };
  const onPointerEnd = () => {
    if (!drag) return;
    commit(drag.from, drag.over);
    setDrag(null);
  };
  const onGripKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const by = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (!by) return;
    e.preventDefault();
    commit(i, Math.min(ids.length - 1, Math.max(0, i + by)));
  };

  return (
    <div className="space-y-2" data-testid="columns-panel">
      <p className="text-xs text-muted-foreground">{t('tx.columns.dragHint')}</p>
      <ul ref={listRef} className="rounded-xl border select-none">
        {ids.map((id, i) => {
          const col = table.getColumn(id)!;
          const label = t(`tx.col.${id}`);
          const pinned = col.getIsPinned() === 'left';
          const dragging = drag?.id === id;
          const y = dragging ? drag.dy : shiftFor(i, drag);
          return (
            <li
              key={id}
              data-testid={`col-row-${id}`}
              style={{ transform: y ? `translateY(${y}px)` : undefined }}
              className={cn(
                'relative flex items-center gap-1 border-b bg-card px-1 py-1 last:border-b-0',
                dragging ? 'z-10 rounded-lg shadow-lg ring-1 ring-ring' : drag && 'transition-transform duration-150',
              )}
            >
              <button
                type="button"
                className={cn(
                  'flex size-11 shrink-0 touch-none items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground',
                  dragging ? 'cursor-grabbing' : 'cursor-grab',
                )}
                aria-label={t('tx.columns.drag', { column: label })}
                title={t('tx.columns.dragHint')}
                data-testid={`col-drag-${id}`}
                onPointerDown={(e) => onPointerDown(e, id, i)}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerEnd}
                onPointerCancel={() => setDrag(null)}
                onKeyDown={(e) => onGripKey(e, i)}
              >
                <GripVertical className="size-4" aria-hidden />
              </button>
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
