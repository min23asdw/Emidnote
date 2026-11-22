import { memo, useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { Row, Table } from '@tanstack/react-table';
import { useVirtualizer, type VirtualItem } from '@tanstack/react-virtual';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/cn';
import { formatDate } from '@/lib/format';
import { useShownDec } from '@/app/useShownDec';
import { columnByKey } from '@/export/columns';
import type { TxRow } from '@/export/txRows';
import { TxCell } from './TxCell';
import { SUMMED } from './useTxTable';
import { useTablePrefs, type Density } from './tablePrefs';

export const ROW_HEIGHT: Record<Density, number> = { compact: 36, comfortable: 48 };
const OVERSCAN = 10; // spec §8

interface TxTableProps {
  table: Table<TxRow>;
  density: Density;
  locale: 'th' | 'en';
  onOpen(row: TxRow): void;
}

/**
 * Pinned columns stick at an offset given as a CSS variable on the table (`--pin-<id>`), so resizing a column only
 * updates the table's style and the header; the memoised body does not re-render while dragging.
 */
function pinStyle(id: string, pinned: boolean, header = false): CSSProperties {
  if (!pinned) return {};
  return { position: 'sticky', left: `var(--pin-${id})`, zIndex: header ? 3 : 1 };
}

function GroupLabel({ row, locale }: { row: Row<TxRow>; locale: 'th' | 'en' }) {
  const v = row.groupingValue as string;
  if (row.groupingColumnId === 'month') return <>{v ? formatDate(`${v}-01`, locale).replace(/^\d+\s/, '') : '–'}</>;
  return <>{v || '–'}</>;
}

/**
 * Transactions table (spec §8): sticky header, pinned columns, shift-click multi-sort, grouping with Σ, and row
 * virtualisation, so 20,000 rows scroll smoothly (only the rows on screen plus 10 are in the DOM).
 */
export function TxTable({ table, density, locale, onOpen }: TxTableProps) {
  const { t } = useTranslation();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const rows = table.getRowModel().rows;
  const height = ROW_HEIGHT[density];
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => height,
    overscan: OVERSCAN,
  });
  const cols = [...table.getLeftVisibleLeafColumns(), ...table.getCenterVisibleLeafColumns()];
  const headers = new Map(table.getFlatHeaders().map((h) => [h.column.id, h]));
  const { sizing, set: setPrefs } = useTablePrefs();
  // Double-click (or Escape) on a column edge drops the user's width; the column is auto-fitted again.
  const autoFit = (id: string) => {
    const { [id]: _drop, ...rest } = sizing;
    setPrefs({ sizing: rest });
  };
  const width = cols.reduce((s, c) => s + c.getSize(), 0);
  const pinVars = Object.fromEntries(
    cols.filter((c) => c.getIsPinned() === 'left').map((c) => [`--pin-${c.id}`, `${c.getStart('left')}px`]),
  ) as CSSProperties;
  // Column ids (with a * for pinned) as one string: the body re-renders when columns change, not when they resize.
  const colKey = cols.map((c) => (c.getIsPinned() === 'left' ? `${c.id}*` : c.id)).join(',');
  const onOpenRef = useRef(onOpen);
  useEffect(() => {
    onOpenRef.current = onOpen;
  });
  const onRow = useCallback((index: number, row: Row<TxRow>) => {
    setActive(index);
    if (row.getIsGrouped()) row.toggleExpanded();
    else onOpenRef.current(row.original);
  }, []);
  const items = virtualizer.getVirtualItems();
  const padTop = items[0]?.start ?? 0;
  const padBottom = virtualizer.getTotalSize() - (items.at(-1)?.end ?? 0);

  // Arrow keys move between rows, Enter opens one (spec §10.4: the table is usable from the keyboard).
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (rows.length === 0) return;
    const step =
      e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : e.key === 'PageDown' ? 10 : e.key === 'PageUp' ? -10 : 0;
    if (step !== 0) {
      e.preventDefault();
      const next = Math.min(rows.length - 1, Math.max(0, active + step));
      setActive(next);
      virtualizer.scrollToIndex(next, { align: 'auto' });
    } else if (e.key === 'Enter' && rows[active]) {
      e.preventDefault();
      onRow(active, rows[active]);
    }
  };

  return (
    <div
      ref={scrollRef}
      className="group/scroll relative h-[calc(100dvh-17rem)] min-h-[420px] overflow-auto rounded-card border bg-card focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      tabIndex={0}
      role="region"
      aria-label={t('tx.title')}
      onKeyDown={onKeyDown}
      data-testid="tx-scroll"
    >
      <table
        className="table-fixed border-separate border-spacing-0 text-sm"
        style={{ width, ...pinVars }}
        aria-rowcount={rows.length + 1}
        data-testid="tx-table"
      >
        <colgroup>
          {cols.map((c) => (
            <col key={c.id} style={{ width: c.getSize() }} />
          ))}
        </colgroup>
        <thead className="sticky top-0 z-10">
          <tr>
            {cols.map((c) => {
              const spec = columnByKey.get(c.id as keyof TxRow)!;
              const sorted = c.getIsSorted();
              const multi = table.getState().sorting.length > 1 ? c.getSortIndex() + 1 : 0;
              return (
                <th
                  key={c.id}
                  scope="col"
                  style={pinStyle(c.id, c.getIsPinned() === 'left', true)}
                  aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : 'none'}
                  className={cn(
                    'relative border-b bg-muted px-0 text-xs font-medium text-muted-foreground',
                    spec.kind === 'num' ? 'text-right' : 'text-left',
                    c.getIsPinned() && 'border-r',
                  )}
                >
                  <button
                    type="button"
                    className={cn(
                      'group/th flex h-10 w-full items-center gap-1 px-3 hover:text-foreground',
                      spec.kind === 'num' && 'justify-end',
                      sorted && 'text-foreground',
                    )}
                    onClick={c.getToggleSortingHandler()}
                    title={t('tx.sortHint')}
                    data-testid={`th-${c.id}`}
                  >
                    <span className="truncate">{t(`tx.col.${c.id}`)}</span>
                    {sorted === 'asc' && <ArrowUp className="size-3 shrink-0" aria-hidden />}
                    {sorted === 'desc' && <ArrowDown className="size-3 shrink-0" aria-hidden />}
                    {!sorted && (
                      <ArrowUpDown
                        className="size-3 shrink-0 opacity-0 transition-opacity group-hover/th:opacity-50"
                        aria-hidden
                      />
                    )}
                    {sorted && multi > 0 && <span className="num text-[10px]">{multi}</span>}
                  </button>
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label={t('tx.resize', { column: t(`tx.col.${c.id}`) })}
                    aria-valuenow={Math.round(c.getSize())}
                    tabIndex={0}
                    title={t('tx.resizeHint')}
                    data-testid={`resize-${c.id}`}
                    onMouseDown={headers.get(c.id)?.getResizeHandler()}
                    onTouchStart={headers.get(c.id)?.getResizeHandler()}
                    onDoubleClick={() => autoFit(c.id)}
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                      const step = e.key === 'ArrowRight' ? 16 : e.key === 'ArrowLeft' ? -16 : 0;
                      if (step) {
                        e.preventDefault();
                        e.stopPropagation();
                        table.setColumnSizing((old) => ({ ...old, [c.id]: Math.max(48, c.getSize() + step) }));
                      } else if (e.key === 'Escape' || e.key === 'Enter') {
                        e.stopPropagation();
                        autoFit(c.id);
                      }
                    }}
                    className={cn(
                      'absolute top-0 right-0 z-10 h-full w-2 cursor-col-resize touch-none select-none',
                      'hover:bg-primary/40 focus-visible:bg-primary/60 focus-visible:outline-none',
                      c.getIsResizing() && 'bg-primary',
                    )}
                  />
                </th>
              );
            })}
          </tr>
        </thead>
        <TxBody
          rows={rows}
          items={items}
          padTop={padTop}
          padBottom={padBottom}
          colKey={colKey}
          height={height}
          locale={locale}
          active={active}
          onRow={onRow}
        />
      </table>
    </div>
  );
}

interface TxBodyProps {
  rows: Row<TxRow>[];
  items: VirtualItem[];
  padTop: number;
  padBottom: number;
  colKey: string;
  height: number;
  locale: 'th' | 'en';
  active: number;
  onRow(index: number, row: Row<TxRow>): void;
}

/** The visible rows. Memoised: a column resize changes none of these props, so no cell re-renders while dragging. */
const TxBody = memo(function TxBody({
  rows,
  items,
  padTop,
  padBottom,
  colKey,
  height,
  locale,
  active,
  onRow,
}: TxBodyProps) {
  const { t } = useTranslation();
  const dec = useShownDec('real');
  const cols = colKey.split(',').map((k) => ({ id: k.replace('*', ''), pinned: k.endsWith('*') }));
  const groupHint = t('tx.groupNet');
  const activeClass =
    'group-focus-visible/scroll:outline-2 group-focus-visible/scroll:-outline-offset-2 group-focus-visible/scroll:outline-ring';
  return (
    <tbody>
      {padTop > 0 && (
        <tr aria-hidden style={{ height: padTop }}>
          <td colSpan={cols.length} />
        </tr>
      )}
      {items.map((vi) => {
        const row = rows[vi.index]!;
        const isActive = vi.index === active;
        if (row.getIsGrouped()) {
          return (
            <tr
              key={row.id}
              style={{ height }}
              className={cn('cursor-pointer bg-muted/60 hover:bg-muted', isActive && activeClass)}
              onClick={() => onRow(vi.index, row)}
              aria-expanded={row.getIsExpanded()}
              data-testid="group-row"
            >
              {cols.map((c, i) => {
                const spec = columnByKey.get(c.id as keyof TxRow)!;
                const base = 'border-b px-3 whitespace-nowrap overflow-hidden text-ellipsis';
                if (i === 0) {
                  return (
                    <td key={c.id} style={pinStyle(c.id, c.pinned)} className={cn(base, 'bg-muted font-semibold')}>
                      <span className="inline-flex items-center gap-1">
                        {row.getIsExpanded() ? (
                          <ChevronDown className="size-4" aria-hidden />
                        ) : (
                          <ChevronRight className="size-4" aria-hidden />
                        )}
                        <GroupLabel row={row} locale={locale} />
                      </span>
                    </td>
                  );
                }
                if (i === 1) {
                  return (
                    <td
                      key={c.id}
                      style={pinStyle(c.id, c.pinned)}
                      className={cn(base, 'bg-muted text-muted-foreground')}
                    >
                      {t('tx.groupCount', { count: row.subRows.length })}
                    </td>
                  );
                }
                return (
                  <td
                    key={c.id}
                    className={cn(base, 'num text-right font-medium')}
                    title={SUMMED.has(c.id) ? groupHint : undefined}
                    data-mask-text
                  >
                    {SUMMED.has(c.id) ? dec(row.getValue<string>(c.id), spec.places) : null}
                  </td>
                );
              })}
            </tr>
          );
        }
        const r = row.original;
        return (
          <tr
            key={row.id}
            style={{ height }}
            className={cn(
              'group cursor-pointer hover:bg-muted/50',
              r.excludedReason && 'text-muted-foreground',
              isActive && activeClass,
            )}
            onClick={() => onRow(vi.index, row)}
            data-testid="tx-row"
            data-excluded={r.excludedReason ?? undefined}
          >
            {cols.map((c, i) => {
              const spec = columnByKey.get(c.id as keyof TxRow)!;
              return (
                <td
                  key={c.id}
                  style={pinStyle(c.id, c.pinned)}
                  className={cn(
                    'overflow-hidden border-b px-3 text-ellipsis whitespace-nowrap',
                    spec.kind === 'num' && 'num text-right',
                    c.pinned && 'border-r bg-card group-hover:bg-muted',
                    row.depth > 0 && i === 0 && 'pl-8',
                  )}
                  data-mask-text={spec.kind === 'num' ? '' : undefined}
                >
                  <TxCell row={r} col={spec} locale={locale} />
                </td>
              );
            })}
          </tr>
        );
      })}
      {padBottom > 0 && (
        <tr aria-hidden style={{ height: padBottom }}>
          <td colSpan={cols.length} />
        </tr>
      )}
    </tbody>
  );
});
