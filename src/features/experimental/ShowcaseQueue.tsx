import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/cn';
import { changeFrom } from './showcase';
import type { ShowItem } from './useShowcase';

/**
 * The showcase's queue, a watchlist standing beside the chart: the series fetched wait in line below, the one on the
 * chart is lit, and the column slides up one row each time the next one goes in (user feedback: the chip trail as a
 * vertical stack queueing into the chart).
 */

/** Row height in px; the column moves by whole rows. */
const ROW = 60;

/** Change as a short percentage: one decimal, none from +1000% on (a ten-bagger shouldn't overflow its pill). */
function pct(c: number): string {
  const v = Math.abs(c * 100);
  return `${c >= 0 ? '+' : '−'}${v >= 1000 ? Math.round(v).toLocaleString('en-US') : v.toFixed(1)}%`;
}

function MiniLine({ values }: { values: readonly number[] }) {
  const d = useMemo(() => {
    const min = Math.min(...values);
    const span = Math.max(...values) - min || 1;
    return values
      .map(
        (v, i) =>
          `${i ? 'L' : 'M'}${((i / (values.length - 1)) * 64).toFixed(1)},${(2 + (1 - (v - min) / span) * 20).toFixed(1)}`,
      )
      .join('');
  }, [values]);
  return (
    <svg viewBox="0 0 64 24" className="h-6 w-16 shrink-0" aria-hidden>
      <path d={d} fill="none" stroke="var(--fs-line)" strokeWidth={1.5} strokeLinejoin="round" />
    </svg>
  );
}

/** Memoised: as the queue grows, a new arrival or a step re-renders only the rows whose state changed. */
const Row = memo(function Row({ item, state }: { item: ShowItem; state: 'played' | 'live' | 'waiting' }) {
  const c = changeFrom(item.spark, item.spark.at(-1)!);
  return (
    <li className={cn('fs-q-row', `fs-q-${state}`)} data-dir={c >= 0 ? 'up' : 'down'} style={{ height: ROW }}>
      <span className="min-w-0 flex-1 truncate text-sm font-semibold">{item.symbol}</span>
      <MiniLine values={item.spark} />
      <span className="fs-q-pill min-w-[4.25rem] shrink-0 rounded-md px-1.5 py-0.5 text-right text-xs font-semibold tabular-nums">
        {pct(c)}
      </span>
    </li>
  );
});

interface QueueProps {
  queue: readonly ShowItem[];
  /** Index of the one on the chart; -1 before the first. */
  pos: number;
}

export function ShowcaseQueue({ queue, pos }: QueueProps) {
  const { t } = useTranslation();
  const waiting = Math.max(0, queue.length - 1 - pos);
  return (
    <div className="fs-q flex min-h-0 flex-col text-left">
      <p className="px-3 pb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {t('exp.stage.showcase.queue', { n: waiting })}
      </p>
      <div className="fs-q-window relative min-h-0 flex-1 overflow-hidden">
        <ol
          data-testid="exp-showcase-queue"
          className="fs-q-list"
          style={{ ['--fs-pos' as string]: Math.max(pos, 0), ['--fs-row' as string]: `${ROW}px` }}
        >
          {queue.map((item, i) => (
            <Row key={item.symbol} item={item} state={i < pos ? 'played' : i === pos ? 'live' : 'waiting'} />
          ))}
        </ol>
      </div>
    </div>
  );
}
