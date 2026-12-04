import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BarChart3, Download, Info, Table2 } from 'lucide-react';
import { cn } from '@/lib/cn';
import { prewarm } from '@/lib/prewarm';
import { base64ToBytes } from '@/lib/base64';
import { fileDate, saveFile } from '@/export/download';
import type { EChartHandle } from './charts/EChart';

export interface TableData {
  columns: string[];
  rows: (string | number)[][];
}

interface ChartCardProps {
  id: string;
  title: string;
  /** How the figure is computed, shown in the info popover. */
  info: string;
  /** Message when there is not enough data; the chart and table are not shown. */
  empty?: string | null;
  /** Built only when the user opens the table view (formatting every row up front was a measurable cost). */
  table: () => TableData;
  className?: string;
  /** Badges or controls shown next to the title. */
  extra?: ReactNode;
  /** Shown at the right edge, just before the table toggle (e.g. a colour key); hidden while showing the table. */
  aside?: ReactNode;
  /** Receives a callback ref for the card's main chart (used by PNG export). */
  children: (chartRef: (h: EChartHandle | null) => void) => ReactNode;
}

/**
 * Charts mount when their card comes within 400px of the viewport, so opening the Dashboard draws only what is on
 * screen (13 ECharts instances at once was the largest cost of the first paint). Once drawn, a chart stays.
 */
function useNearViewport(): [observe: (el: HTMLElement | null) => void, seen: boolean] {
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === 'undefined');
  const io = useRef<IntersectionObserver | null>(null);
  const observe = useCallback((el: HTMLElement | null) => {
    io.current?.disconnect();
    io.current = null;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setSeen(true);
          observer.disconnect();
        }
      },
      { rootMargin: '400px 0px' },
    );
    observer.observe(el);
    io.current = observer;
  }, []);
  // The guided tour draws the rest ahead, while a stop is being read (see prewarm): its next scroll then draws nothing.
  useEffect(() => (seen ? undefined : prewarm(() => setSeen(true))), [seen]);
  return [observe, seen];
}

/**
 * Spec §10.4 ChartCard: title + info, "view as table" (accessible fallback, spec §10.4), PNG export and an empty
 * state for every widget (spec §13 M5).
 */
export function ChartCard({ id, title, info, empty, table, className, extra, aside, children }: ChartCardProps) {
  const { t } = useTranslation();
  const [asTable, setAsTable] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [chart, setChart] = useState<EChartHandle | null>(null);
  const [observe, seen] = useNearViewport();
  // Escape closes the info panel, wherever the focus is.
  useEffect(() => {
    if (!showInfo) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setShowInfo(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showInfo]);

  const png = () => {
    const url = chart?.toPng();
    if (!url) return;
    saveFile(base64ToBytes(url.split(',')[1] ?? ''), `emidnote-${id}-${fileDate()}.png`, 'image/png');
  };

  return (
    <section
      ref={observe}
      className={cn('min-w-0 rounded-card border bg-card p-4 shadow-sm', className)}
      aria-labelledby={`w-${id}`}
      data-testid={`widget-${id}`}
    >
      {/* Title, extras and actions wrap as separate items, so a long badge drops to its own line instead of
          squeezing the title to one word per line; the actions always sit at the right edge. */}
      <header className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1">
        <div className="flex min-w-0 items-center gap-1">
          <h2 id={`w-${id}`} className="min-w-0 text-base font-semibold">
            {title}
          </h2>
          <button
            type="button"
            className="inline-flex size-8 pointer-coarse:size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted"
            aria-label={t('dash.info')}
            aria-expanded={showInfo}
            aria-controls={`info-${id}`}
            onClick={() => setShowInfo((v) => !v)}
          >
            <Info className="size-4" aria-hidden />
          </button>
        </div>
        {extra && (
          <div className="flex max-w-full min-w-0 flex-wrap items-center gap-1 *:max-w-full *:text-balance *:whitespace-normal">
            {extra}
          </div>
        )}
        {!empty && (
          // With an aside the group may wrap (the key above the buttons) instead of running off a phone screen.
          <div className={cn('ms-auto flex items-center gap-1', aside ? 'flex-wrap justify-end' : 'shrink-0')}>
            {aside && !asTable && <div className="me-1 flex items-center">{aside}</div>}
            <button
              type="button"
              className="inline-flex h-8 pointer-coarse:h-11 items-center gap-1 rounded-lg px-2 text-xs text-muted-foreground hover:bg-muted"
              onClick={() => setAsTable((v) => !v)}
              aria-pressed={asTable}
              data-testid={`toggle-table-${id}`}
            >
              {asTable ? <BarChart3 className="size-4" aria-hidden /> : <Table2 className="size-4" aria-hidden />}
              {asTable ? t('dash.viewChart') : t('dash.viewTable')}
            </button>
            {!asTable && (
              <button
                type="button"
                className="inline-flex size-8 pointer-coarse:size-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"
                onClick={png}
                aria-label={t('dash.png')}
                title={t('dash.png')}
              >
                <Download className="size-4" aria-hidden />
              </button>
            )}
          </div>
        )}
      </header>
      {showInfo && (
        <p id={`info-${id}`} className="mb-3 rounded-lg bg-muted p-2 text-xs text-muted-foreground">
          {info}
        </p>
      )}
      {empty ? (
        <p
          className="flex min-h-32 items-center justify-center rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground"
          data-testid={`empty-${id}`}
        >
          {empty}
        </p>
      ) : asTable ? (
        <TableView id={id} data={table()} />
      ) : seen ? (
        children(setChart)
      ) : (
        <div className="h-60 animate-pulse rounded-lg bg-muted/60" aria-hidden />
      )}
    </section>
  );
}

function TableView({ id, data }: { id: string; data: TableData }) {
  return (
    <div className="max-h-96 overflow-auto rounded-lg border" data-testid={`table-${id}`}>
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
          <tr>
            {data.columns.map((c, i) => (
              <th key={c} scope="col" className={cn('px-3 py-2 font-medium', i === 0 ? 'text-left' : 'text-right')}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {data.rows.map((r, i) => (
            <tr key={i}>
              {r.map((v, j) => (
                <td key={j} className={cn('px-3 py-1.5', j === 0 ? 'text-left' : 'num text-right')}>
                  {v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
