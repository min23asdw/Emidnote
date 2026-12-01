import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { getDb } from '@/db/dexie';
import { readAllSplits } from '@/features/transactions/splitStore';
import type { ChartTheme } from '@/features/dashboard/charts/theme';
import { tooltipStyle } from '@/features/dashboard/fmt';
import { ratioLabel, type StockSplit } from '@/domain/stockSplits';
import { splitMarkers } from './splitMarkers';

const NO_SPLITS: StockSplit[] = [];

/**
 * An ECharts markLine with a dashed vertical line and a "SNDK 8:1" label at each split of the shown tickers that falls
 * inside the weeks, or null when there is none. The prices here are raw (not split-adjusted), so the line says why a
 * price drops or jumps; it changes no data. Attach it to one series of the chart.
 */
export function useSplitMarkLine(symbols: readonly string[], weeks: readonly string[], theme: ChartTheme) {
  const { t } = useTranslation();
  const splits = useLiveQuery(() => readAllSplits(getDb()), [], NO_SPLITS);
  const key = symbols.join('|');
  return useMemo(() => {
    const markers = splitMarkers(splits, key ? key.split('|') : [], weeks);
    if (markers.length === 0) return null;
    const byId = new Map(splits.map((s) => [s.id, s]));
    const tip = (id: string) => {
      const s = byId.get(id);
      if (!s) return '';
      const text = t(s.to < s.from ? 'tx.split.reverse' : 'tx.split.forward', { ratio: ratioLabel(s), date: s.date });
      return `${s.symbol}: ${text}`;
    };
    return {
      silent: false,
      symbol: 'none',
      lineStyle: { color: theme.muted, type: 'dashed', width: 1 },
      label: {
        show: true,
        position: 'insideEndTop',
        rotate: 90,
        color: theme.fg,
        fontSize: 11,
        formatter: (p: { data: { text: string } }) => p.data.text,
      },
      tooltip: {
        ...tooltipStyle(theme),
        trigger: 'item',
        formatter: (p: { data: { id: string } }) => tip(p.data.id),
      },
      data: markers.map((m) => ({ xAxis: m.week, id: m.id, text: m.text })),
    };
  }, [splits, key, weeks, theme, t]);
}
