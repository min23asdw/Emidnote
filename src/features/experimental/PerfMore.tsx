import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ChartCard } from '@/features/dashboard/ChartCard';
import { EChart } from '@/features/dashboard/charts/EChart';
import {
  axisLabelFmt,
  axisStyle,
  chartHeight,
  monthLabel,
  pct,
  shadowTooltip,
  tooltipStyle,
} from '@/features/dashboard/fmt';
import type { PerfAnalytics } from '@/domain/perfAnalytics';
import { lineSeries, timeAxis, type ChartProps } from './PerfCharts';

/**
 * Experimental charts that read the portfolio like a fund factsheet: the month × year return grid, how much of each
 * year's return came from the baht, and how concentrated the portfolio has been over time.
 */

interface MoreProps extends ChartProps {
  a: PerfAnalytics;
}

const pctAxis = (theme: ChartProps['theme'], locale: ChartProps['locale']) => ({
  type: 'value',
  ...axisStyle(theme),
  axisLabel: axisLabelFmt(theme, (v: number) => pct(v, locale, 0)),
});

const MONTHS = Array.from({ length: 12 }, (_, i) => `2024-${String(i + 1).padStart(2, '0')}`);

/** #5 Month × year returns, each cell labelled (colour is never the only cue), with the year's total last. */
export function MonthlyGridChart({ a, theme, locale, phone }: MoreProps) {
  const { t } = useTranslation();
  const g = a.monthly;
  const option = useMemo(() => {
    const cols = [...MONTHS.map((m) => monthLabel(m, locale).split(' ')[0]!), t('exp.grid.year')];
    const cells: [number, number, number | '-'][] = [];
    g.years.forEach((_, y) => {
      g.values[y]!.forEach((v, m) => cells.push([m, y, v ?? '-']));
      cells.push([12, y, g.yearTotal[y] ?? '-']);
    });
    const monthMax = Math.max(0.01, ...g.values.flat().map((v) => Math.abs(v ?? 0)));
    return {
      tooltip: {
        ...tooltipStyle(theme),
        formatter: (p: { value: [number, number, number | '-'] }) =>
          `${g.years[p.value[1]]} · ${cols[p.value[0]]}<br/>${p.value[2] === '-' ? '–' : pct(p.value[2], locale)}`,
      },
      grid: { left: 8, right: 8, top: 8, bottom: 8, containLabel: true },
      xAxis: { type: 'category', data: cols, ...axisStyle(theme), splitArea: { show: false } },
      yAxis: { type: 'category', data: g.years.map(String), inverse: true, ...axisStyle(theme) },
      visualMap: {
        show: false,
        min: -monthMax,
        max: monthMax,
        dimension: 2,
        inRange: { color: [theme.negative, theme.card, theme.positive] },
      },
      series: [
        {
          type: 'heatmap',
          data: cells,
          label: {
            show: !phone,
            color: theme.fg,
            fontSize: 10,
            formatter: (p: { value: [number, number, number | '-'] }) =>
              p.value[2] === '-' ? '' : pct(p.value[2], locale, 1),
          },
          itemStyle: { borderColor: theme.border, borderWidth: 1 },
        },
      ],
    };
  }, [g, theme, locale, phone, t]);
  return (
    <ChartCard
      id="exp-grid"
      title={t('exp.grid.title')}
      info={t('exp.grid.info')}
      empty={g.years.length === 0 ? t('exp.noTrades') : null}
      className="col-span-full"
      table={() => ({
        columns: [t('exp.yearly.year'), ...MONTHS.map((m) => monthLabel(m, locale).split(' ')[0]!), t('exp.grid.year')],
        rows: g.years.map((y, i) => [
          y,
          ...g.values[i]!.map((v) => pct(v, locale)),
          pct(g.yearTotal[i] ?? null, locale),
        ]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={Math.max(160, 48 + g.years.length * (phone ? 28 : 36))}
          label={t('exp.grid.title')}
          theme={theme}
          testId="chart-exp-grid"
        />
      )}
    </ChartCard>
  );
}

/** #4 Each year's THB return split into the stocks' USD move and the baht's move. */
export function FxSplitChart({ a, theme, locale, phone }: MoreProps) {
  const { t } = useTranslation();
  const s = a.fxSplit;
  const option = useMemo(
    () => ({
      tooltip: { ...shadowTooltip(theme), valueFormatter: (v: number | null) => pct(v, locale) },
      legend: { top: 0, textStyle: { color: theme.fg } },
      grid: { left: 8, right: 8, top: 32, bottom: 8, containLabel: true },
      xAxis: { type: 'category', data: s.years.map(String), ...axisStyle(theme) },
      yAxis: pctAxis(theme, locale),
      series: [
        {
          name: t('exp.fxSplit.price'),
          type: 'bar',
          stack: 'split',
          data: s.price,
          itemStyle: { color: theme.primary },
          barMaxWidth: 36,
        },
        {
          name: t('exp.fxSplit.fx'),
          type: 'bar',
          stack: 'split',
          data: s.fx,
          itemStyle: { color: theme.accent, decal: { symbol: 'rect', dashArrayX: [1, 0], dashArrayY: [2, 4] } },
          barMaxWidth: 36,
        },
        {
          name: t('exp.fxSplit.total'),
          type: 'scatter',
          data: s.total,
          symbol: 'diamond',
          symbolSize: 12,
          itemStyle: { color: theme.fg },
          z: 5,
        },
      ],
    }),
    [s, theme, locale, t],
  );
  return (
    <ChartCard
      id="exp-fxsplit"
      title={t('exp.fxSplit.title')}
      info={t('exp.fxSplit.info')}
      empty={s.years.length === 0 ? t('exp.noTrades') : null}
      className="col-span-full lg:col-span-6"
      table={() => ({
        columns: [t('exp.yearly.year'), t('exp.fxSplit.price'), t('exp.fxSplit.fx'), t('exp.fxSplit.total')],
        rows: s.years.map((y, i) => [y, pct(s.price[i]!, locale), pct(s.fx[i]!, locale), pct(s.total[i]!, locale)]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={chartHeight(phone, 300)}
          label={t('exp.fxSplit.title')}
          theme={theme}
          testId="chart-exp-fxsplit"
        />
      )}
    </ChartCard>
  );
}

/** #7 Weight of the largest holding and the top five, week by week. */
export function ConcentrationChart({ a, r, theme, locale, phone }: MoreProps) {
  const { t } = useTranslation();
  const c = a.concentration;
  const option = useMemo(
    () => ({
      tooltip: {
        ...tooltipStyle(theme),
        trigger: 'axis',
        formatter: (ps: { dataIndex: number }[]) => {
          const i = ps[0]?.dataIndex ?? 0;
          return [
            r.weeks[i],
            `${t('exp.conc.top1')}: ${pct(c.top1[i] ?? null, locale)}${c.leader[i] ? ` (${c.leader[i]})` : ''}`,
            `${t('exp.conc.top5')}: ${pct(c.top5[i] ?? null, locale)}`,
            t('exp.conc.count', { n: c.count[i] ?? 0 }),
          ].join('<br/>');
        },
      },
      legend: { top: 0, textStyle: { color: theme.fg } },
      grid: { left: 8, right: 8, top: 32, bottom: 8, containLabel: true },
      xAxis: timeAxis(theme),
      yAxis: { ...pctAxis(theme, locale), min: 0, max: 1 },
      series: [
        lineSeries(t('exp.conc.top1'), c.top1, r.weeks, theme.negative, {
          lineStyle: { width: 2, color: theme.negative },
        }),
        lineSeries(t('exp.conc.top5'), c.top5, r.weeks, theme.primary, {
          lineStyle: { width: 2, type: 'dashed', color: theme.primary },
        }),
      ],
    }),
    [c, r.weeks, theme, locale, t],
  );
  return (
    <ChartCard
      id="exp-conc"
      title={t('exp.conc.title')}
      info={t('exp.conc.info')}
      empty={c.top1.every((v) => v === null) ? t('exp.noTrades') : null}
      className="col-span-full lg:col-span-6"
      table={() => ({
        columns: [t('exp.conc.week'), t('exp.conc.top1'), t('exp.conc.leader'), t('exp.conc.top5'), t('exp.conc.held')],
        rows: r.weeks
          .map((w, i) => [
            w,
            pct(c.top1[i] ?? null, locale),
            c.leader[i] ?? '–',
            pct(c.top5[i] ?? null, locale),
            c.count[i] ?? 0,
          ])
          .reverse(),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={chartHeight(phone, 300)}
          label={t('exp.conc.title')}
          theme={theme}
          testId="chart-exp-conc"
        />
      )}
    </ChartCard>
  );
}
