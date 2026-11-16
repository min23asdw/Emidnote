import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/cn';
import { ChartCard } from '../ChartCard';
import { EChart } from '../charts/EChart';
import { currencySymbol, money, tooltipStyle } from '../fmt';
import { HEATMAP_MODES, heatCells, shade, type HeatCell, type HeatmapMode } from './heatmapCells';
import type { WidgetProps } from './types';

const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const TH_DAYS = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
const TITLE_KEY: Record<HeatmapMode, string> = { buy: 'title', sell: 'titleSell', both: 'titleBoth' };
/** Gap kept inside each cell so the calendar grid lines stay visible around the colour. */
const INSET = 1;

/** The slice of ECharts' custom-series API the cell renderer uses. */
interface CellParams {
  coordSys: { cellWidth: number; cellHeight: number };
}
interface CellApi {
  value: (dim: number) => number | string;
  coord: (value: unknown) => number[];
}
interface Rect {
  type: 'rect';
  shape: { x: number; y: number; width: number; height: number };
  style: { fill: string };
}

/** 'rgb(r, g, b)' (what the chart theme gives) → 'rgba(r, g, b, a)'. */
function withAlpha(rgb: string, alpha: number): string {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(rgb);
  return m ? `rgba(${m[1]}, ${m[2]}, ${m[3]}, ${alpha})` : alpha > 0 ? rgb : 'transparent';
}

const segBtn = 'h-8 rounded-md px-2.5 text-xs whitespace-nowrap';
const segOn = 'bg-card font-medium shadow-sm';

/** #2 Calendar heatmap of money bought (green), sold (red) or both per day; click a day to see its trades. */
export function HeatmapWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [mode, setMode] = useState<HeatmapMode>('buy');
  const years = m.heatmap.years;
  const [picked, setPicked] = useState<number | null>(null);
  const year = picked !== null && years.includes(picked) ? picked : (years.at(-1) ?? new Date().getFullYear());
  const { cells, maxBuy, maxSell } = useMemo(
    () => heatCells(mode, m.heatmap.days, m.heatmap.sellDays, year),
    [mode, m.heatmap.days, m.heatmap.sellDays, year],
  );
  const sym = currencySymbol(m.currency);
  const title = t(`dash.heatmap.${TITLE_KEY[mode]}`);

  const option = useMemo(() => {
    // The shade goes into the fill colour itself: an animated style.opacity is lost when the option is replaced.
    const rect = (x: number, y: number, width: number, height: number, colour: string, alpha: number): Rect => ({
      type: 'rect',
      shape: { x, y, width, height },
      style: { fill: withAlpha(colour, alpha) },
    });
    const renderItem = (params: CellParams, api: CellApi) => {
      const [cx = 0, cy = 0] = api.coord(api.value(0));
      const w = params.coordSys.cellWidth - INSET * 2;
      const h = params.coordSys.cellHeight - INSET * 2;
      const x = cx - w / 2;
      const y = cy - h / 2;
      const buy = shade(Number(api.value(1)), maxBuy);
      const sell = shade(Number(api.value(2)), maxSell);
      if (mode === 'buy') return rect(x, y, w, h, theme.positive, buy);
      if (mode === 'sell') return rect(x, y, w, h, theme.negative, sell);
      return {
        type: 'group',
        children: [rect(x, y, w / 2, h, theme.positive, buy), rect(x + w / 2, y, w / 2, h, theme.negative, sell)],
      };
    };
    const line = (label: string, v: number) => `${label} ${sym}${money(v, locale)}`;
    return {
      tooltip: {
        ...tooltipStyle(theme),
        formatter: (p: { value: HeatCell }) => {
          const [d, buy, sell] = p.value;
          const rows = [d];
          if (mode !== 'sell') rows.push(line(t('dash.heatmap.buy'), buy));
          if (mode !== 'buy') rows.push(line(t('dash.heatmap.sell'), sell));
          return rows.join('<br/>');
        },
      },
      calendar: {
        range: String(year),
        orient: phone ? 'vertical' : 'horizontal',
        cellSize: phone ? [14, 14] : ['auto', 16],
        top: phone ? 30 : 24,
        left: phone ? 30 : 36,
        right: phone ? 10 : 12,
        itemStyle: { color: theme.card, borderColor: theme.border, borderWidth: 1 },
        splitLine: { lineStyle: { color: theme.muted, width: 1 } },
        yearLabel: { show: false },
        dayLabel: { color: theme.muted, fontSize: 10, nameMap: locale === 'th' ? TH_DAYS : 'en' },
        monthLabel: { color: theme.muted, fontSize: 10, nameMap: locale === 'th' ? TH_MONTHS : 'en' },
      },
      series: [
        {
          type: 'custom',
          coordinateSystem: 'calendar',
          // Above the calendar's filled day cells: they share z 2, so after a mode switch rebuilds the chart
          // the cells were painted over the colours.
          z: 3,
          // dimension 0 is a date, so api.value(0) gives a timestamp the calendar can place
          dimensions: [{ name: 'date', type: 'time' }, 'buy', 'sell'],
          renderItem,
          data: cells,
        },
      ],
    };
  }, [theme, year, cells, maxBuy, maxSell, mode, phone, locale, sym, t]);

  const modeToggle = (
    <div className="flex gap-0.5 rounded-lg bg-muted p-0.5" role="group" aria-label={t('dash.heatmap.mode')}>
      {HEATMAP_MODES.map((md) => (
        <button
          key={md}
          type="button"
          className={cn(segBtn, mode === md && segOn)}
          aria-pressed={mode === md}
          onClick={() => setMode(md)}
          data-testid={`heatmap-mode-${md}`}
        >
          <span
            aria-hidden
            className={cn(
              'mr-1 inline-block size-2 rounded-sm align-middle',
              md === 'buy' && 'bg-positive',
              md === 'sell' && 'bg-negative',
              md === 'both' && 'bg-[linear-gradient(90deg,var(--positive)_50%,var(--negative)_50%)]',
            )}
          />
          {t(`dash.heatmap.${md}`)}
        </button>
      ))}
    </div>
  );

  return (
    <ChartCard
      id="heatmap"
      title={title}
      info={t('dash.heatmap.info')}
      empty={years.length === 0 ? t('dash.empty.noTrades') : null}
      className="col-span-full"
      table={() => ({
        columns: [
          t('dash.col.date'),
          ...(mode !== 'sell' ? [`${t('dash.heatmap.buy')} (${m.currency})`] : []),
          ...(mode !== 'buy' ? [`${t('dash.heatmap.sell')} (${m.currency})`] : []),
        ],
        rows: cells.map(([d, buy, sell]) => [
          d,
          ...(mode !== 'sell' ? [money(buy, locale)] : []),
          ...(mode !== 'buy' ? [money(sell, locale)] : []),
        ]),
      })}
      extra={
        <div className="flex flex-wrap items-center gap-2">
          {modeToggle}
          {years.length > 1 && (
            <select
              className="h-8 rounded-lg border bg-background px-2 text-sm"
              value={year}
              onChange={(e) => setPicked(Number(e.target.value))}
              aria-label={t('dash.heatmap.year')}
              data-testid="heatmap-year"
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  {locale === 'th' ? y + 543 : y}
                </option>
              ))}
            </select>
          )}
        </div>
      }
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={phone ? 700 : 150}
          label={title}
          theme={theme}
          testId="chart-heatmap"
          onClick={(p) => {
            const v = p.value as HeatCell | undefined;
            if (v?.[0]) navigate(`/transactions?date=${v[0]}`);
          }}
        />
      )}
    </ChartCard>
  );
}
