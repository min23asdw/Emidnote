import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { Row, Table } from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/cn';
import { formatDate } from '@/lib/format';
import { useShownDec } from '@/app/useShownDec';
import type { TxRow } from '@/export/txRows';
import { TypeBadge } from './TxCell';

const CARD = 76;
const GROUP = 52;

interface TxCardsProps {
  table: Table<TxRow>;
  locale: 'th' | 'en';
  onOpen(row: TxRow): void;
}

/** Phone layout (spec §8): a card per row — ticker, type, date, THB, units — tap for the detail sheet. */
export function TxCards({ table, locale, onOpen }: TxCardsProps) {
  const { t } = useTranslation();
  const dec = useShownDec('real');
  const scrollRef = useRef<HTMLDivElement>(null);
  const rows = table.getRowModel().rows;
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => (rows[i]?.getIsGrouped() ? GROUP : CARD),
    overscan: 10,
  });

  const group = (row: Row<TxRow>) => (
    <button
      type="button"
      className="flex h-full w-full items-center justify-between gap-2 rounded-xl bg-muted px-3 text-left text-sm font-semibold"
      onClick={() => row.toggleExpanded()}
      aria-expanded={row.getIsExpanded()}
      data-testid="group-row"
    >
      <span className="inline-flex min-w-0 items-center gap-1">
        {row.getIsExpanded() ? (
          <ChevronDown className="size-4" aria-hidden />
        ) : (
          <ChevronRight className="size-4" aria-hidden />
        )}
        <span className="truncate">{String(row.groupingValue || '–')}</span>
        <span className="font-normal text-muted-foreground">· {t('tx.groupCount', { count: row.subRows.length })}</span>
      </span>
      <span className="num" title={t('tx.groupNet')} data-mask-text>
        {dec(row.getValue<string>('totalThb'))} ฿
      </span>
    </button>
  );

  const card = (r: TxRow) => (
    <button
      type="button"
      onClick={() => onOpen(r)}
      className={cn(
        'flex h-full w-full flex-col justify-center gap-1 rounded-xl border bg-card px-3 text-left',
        r.excludedReason && 'text-muted-foreground',
      )}
      data-testid="tx-card"
      data-excluded={r.excludedReason ?? undefined}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2">
          <span className={cn('truncate font-semibold', r.excludedReason && 'line-through')}>{r.symbol}</span>
          <TypeBadge row={r} link={false} />
        </span>
        <span className="num font-medium whitespace-nowrap" data-mask-text>
          {dec(r.totalThb)} ฿
        </span>
      </span>
      <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>{formatDate(r.tradeDate, locale)}</span>
        <span className="num" data-mask-text>
          {dec(r.units, 7)} {t('tx.unitsShort')}
        </span>
      </span>
    </button>
  );

  return (
    <div
      ref={scrollRef}
      className="h-[calc(100dvh-15rem)] min-h-[360px] overflow-auto"
      data-testid="tx-scroll"
      aria-label={t('tx.title')}
    >
      <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
        {virtualizer.getVirtualItems().map((vi) => {
          const row = rows[vi.index]!;
          return (
            <div
              key={row.id}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                height: vi.size - 6,
                transform: `translateY(${vi.start}px)`,
              }}
            >
              {row.getIsGrouped() ? group(row) : card(row.original)}
            </div>
          );
        })}
      </div>
    </div>
  );
}
