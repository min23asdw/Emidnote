import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BarChart3, Download, Info, Table2 } from 'lucide-react';
import { cn } from '@/lib/cn';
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
  table: TableData;
  className?: string;
  /** Badges or controls shown next to the title. */
  extra?: ReactNode;
  /** Receives a callback ref for the card's main chart (used by PNG export). */
  children: (chartRef: (h: EChartHandle | null) => void) => ReactNode;
}

/**
 * Spec §10.4 ChartCard: title + info, "view as table" (accessible fallback, spec §10.4), PNG export and an empty
 * state for every widget (spec §13 M5).
 */
export function ChartCard({ id, title, info, empty, table, className, extra, children }: ChartCardProps) {
  const { t } = useTranslation();
  const [asTable, setAsTable] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [chart, setChart] = useState<EChartHandle | null>(null);

  const png = () => {
    const url = chart?.toPng();
    if (!url) return;
    saveFile(base64ToBytes(url.split(',')[1] ?? ''), `emidnote-${id}-${fileDate()}.png`, 'image/png');
  };

  return (
    <section
      className={cn('min-w-0 rounded-card border bg-card p-4 shadow-sm', className)}
      aria-labelledby={`w-${id}`}
      data-testid={`widget-${id}`}
    >
      <header className="mb-2 flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1">
          <h2 id={`w-${id}`} className="text-base font-semibold">
            {title}
          </h2>
          <button
            type="button"
            className="inline-flex size-8 items-center justify-center rounded-full text-muted-foreground hover:bg-muted"
            aria-label={t('dash.info')}
            aria-expanded={showInfo}
            onClick={() => setShowInfo((v) => !v)}
          >
            <Info className="size-4" aria-hidden />
          </button>
          {extra}
        </div>
        {!empty && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs text-muted-foreground hover:bg-muted"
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
                className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"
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
      {showInfo && <p className="mb-3 rounded-lg bg-muted p-2 text-xs text-muted-foreground">{info}</p>}
      {empty ? (
        <p
          className="flex min-h-32 items-center justify-center rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground"
          data-testid={`empty-${id}`}
        >
          {empty}
        </p>
      ) : asTable ? (
        <div className="max-h-96 overflow-auto rounded-lg border" data-testid={`table-${id}`}>
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
              <tr>
                {table.columns.map((c, i) => (
                  <th key={c} scope="col" className={cn('px-3 py-2 font-medium', i === 0 ? 'text-left' : 'text-right')}>
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {table.rows.map((r, i) => (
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
      ) : (
        children(setChart)
      )}
    </section>
  );
}
