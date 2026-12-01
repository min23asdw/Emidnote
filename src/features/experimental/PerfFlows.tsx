import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { ChartCard } from '@/features/dashboard/ChartCard';
import { EChart } from '@/features/dashboard/charts/EChart';
import {
  axisLabelFmt,
  axisStyle,
  chartHeight,
  compact,
  dayLabel,
  money,
  monthLabel,
  pct,
  shadowTooltip,
  tooltipStyle,
} from '@/features/dashboard/fmt';
import { rollingReturns, sellSummary } from '@/domain/perfFlows';
import type { PerfAnalytics } from '@/domain/perfAnalytics';
import { BENCH_COLOR, lineSeries, timeAxis, type ChartProps } from './PerfCharts';
import { barRadius, legendStyle } from '@/features/dashboard/charts/chartStyle';

/** Money in and out by month, the 12-month rolling return against the benchmarks, and the outcome of each sale. */

const bahtAxis = (theme: ChartProps['theme'], locale: ChartProps['locale']) => ({
  type: 'value',
  ...axisStyle(theme),
  axisLabel: axisLabelFmt(theme, (v: number) => compact(v, locale)),
});
const zeroLine = (color: string) => ({
  silent: true,
  symbol: 'none',
  label: { show: false },
  lineStyle: { color, type: 'solid', width: 1 },
  data: [{ yAxis: 0 }],
});

/** THB bought (up) and sold (down) per month, with the portfolio value at month end on the right axis. */
export function MonthlyFlowsChart({ a, theme, locale, phone }: ChartProps & { a: PerfAnalytics }) {
  const { t } = useTranslation();
  const f = a.flows;
  const option = useMemo(() => {
    const outColor = theme.palette[1] ?? theme.accent;
    return {
      tooltip: {
        ...shadowTooltip(theme),
        formatter: (ps: { dataIndex: number }[]) => {
          const i = ps[0]?.dataIndex ?? 0;
          return [
            `<b>${monthLabel(f.months[i]!, locale)}</b>`,
            `${t('exp.flows.in')} ฿${money(f.inflow[i]!, locale, 0)}`,
            `${t('exp.flows.out')} ฿${money(-f.outflow[i]!, locale, 0)}`,
            `${t('exp.flows.value')} ฿${money(f.value[i]!, locale, 0)}`,
          ].join('<br/>');
        },
      },
      legend: legendStyle(theme),
      grid: { left: 8, right: 8, top: 32, bottom: 8, containLabel: true },
      xAxis: {
        type: 'category',
        data: f.months.map((m) => monthLabel(m, locale)),
        ...axisStyle(theme),
        splitLine: { show: false },
      },
      yAxis: [bahtAxis(theme, locale), { ...bahtAxis(theme, locale), splitLine: { show: false } }],
      series: [
        {
          name: t('exp.flows.in'),
          type: 'bar',
          stack: 'flow',
          data: f.inflow,
          itemStyle: { color: theme.primary, borderRadius: barRadius(1, false) },
          barMaxWidth: 22,
        },
        {
          name: t('exp.flows.out'),
          type: 'bar',
          stack: 'flow',
          data: f.outflow,
          itemStyle: { color: outColor, borderRadius: barRadius(-1, false) },
          barMaxWidth: 22,
        },
        {
          name: t('exp.flows.value'),
          type: 'line',
          yAxisIndex: 1,
          symbol: 'none',
          data: f.value,
          smooth: 0.3,
          lineStyle: { color: theme.fg, width: 2.5 },
          itemStyle: { color: theme.fg },
        },
      ],
    };
  }, [f, theme, locale, t]);
  return (
    <ChartCard
      id="exp-flows"
      title={t('exp.flows.title')}
      info={t('exp.flows.info')}
      empty={f.months.length === 0 ? t('dash.empty.noHoldings') : null}
      table={() => ({
        columns: [t('dash.col.date'), t('exp.flows.in'), t('exp.flows.out'), t('exp.flows.value')],
        rows: f.months.map((m, i) => [
          m,
          money(f.inflow[i]!, locale),
          money(-f.outflow[i]!, locale),
          money(f.value[i]!, locale),
        ]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={chartHeight(phone, 320)}
          label={t('exp.flows.title')}
          theme={theme}
          testId="chart-exp-flows"
        />
      )}
    </ChartCard>
  );
}

/** Return over the last 52 weeks, week by week: the portfolio against each benchmark. */
export function RollingChart({ r, theme, locale, phone }: ChartProps) {
  const { t } = useTranslation();
  const roll = useMemo(() => rollingReturns(r), [r]);
  const any = roll.portfolio.some((v) => v !== null);
  const option = useMemo(() => {
    const bench = BENCH_COLOR(theme);
    // The first year has no window yet: start the axis where the portfolio line starts, not at the first price.
    const from = Math.max(
      0,
      roll.portfolio.findIndex((v) => v !== null),
    );
    const weeks = r.weeks.slice(from);
    return {
      tooltip: {
        ...tooltipStyle(theme),
        trigger: 'axis',
        formatter: (
          ps: { seriesName: string; dataIndex: number; marker: string; value: [string, number | null] }[],
        ) => {
          const rows = ps
            .filter((p) => p.value[1] !== null)
            .map((p) => `${p.marker}${p.seriesName}: ${pct(p.value[1], locale)}`);
          return [`<b>${weeks[ps[0]?.dataIndex ?? 0]}</b>`, ...rows].join('<br/>');
        },
      },
      legend: legendStyle(theme),
      grid: { left: 8, right: 16, top: 32, bottom: 8, containLabel: true },
      xAxis: timeAxis(theme),
      yAxis: {
        type: 'value',
        ...axisStyle(theme),
        axisLabel: axisLabelFmt(theme, (v: number) => pct(v, locale, 0)),
      },
      series: [
        lineSeries(t('exp.rolling.portfolio'), roll.portfolio.slice(from), weeks, theme.primary, {
          lineStyle: { color: theme.primary, width: 3 },
          markLine: zeroLine(theme.muted),
        }),
        ...roll.benchmarks.map((b) =>
          lineSeries(b.symbol, b.values.slice(from), weeks, bench[b.symbol] ?? theme.muted, {
            z: b.symbol === 'QQQ' ? 3 : 2,
          }),
        ),
      ],
    };
  }, [roll, r.weeks, theme, locale, t]);
  return (
    <ChartCard
      id="exp-rolling"
      title={t('exp.rolling.title')}
      info={t('exp.rolling.info')}
      empty={any ? null : t('exp.rolling.empty')}
      table={() => ({
        columns: [t('dash.col.date'), t('exp.rolling.portfolio'), ...roll.benchmarks.map((b) => b.symbol)],
        rows: r.weeks.flatMap((w, i) =>
          roll.portfolio[i] === null
            ? []
            : [[w, pct(roll.portfolio[i]!, locale), ...roll.benchmarks.map((b) => pct(b.values[i] ?? null, locale))]],
        ),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={chartHeight(phone, 320)}
          label={t('exp.rolling.title')}
          theme={theme}
          testId="chart-exp-rolling"
        />
      )}
    </ChartCard>
  );
}

/** One point per sale: days held across, return up, size by the money; green for a gain, red for a loss. */
export function SalesChart({ a, theme, locale, phone }: ChartProps & { a: PerfAnalytics }) {
  const { t } = useTranslation();
  const sales = a.sales;
  const sum = useMemo(() => sellSummary(sales), [sales]);
  const option = useMemo(() => {
    const maxAmt = Math.max(1, ...sales.map((s) => s.amountTHB));
    return {
      tooltip: {
        ...tooltipStyle(theme),
        formatter: (p: { dataIndex: number }) => {
          const x = sales[p.dataIndex]!;
          return [
            `${x.symbol} · ${dayLabel(x.date, locale)}`,
            `${t('exp.sales.ret')} ${pct(x.ret, locale)}`,
            `${t('exp.sales.days')} ${Math.round(x.days)}`,
            `฿${money(x.amountTHB, locale, 0)}`,
          ].join('<br/>');
        },
      },
      grid: { left: 8, right: 16, top: 16, bottom: 24, containLabel: true },
      xAxis: {
        type: 'value',
        name: t('exp.sales.days'),
        nameLocation: 'middle',
        nameGap: 28,
        nameTextStyle: { color: theme.muted },
        min: 0,
        ...axisStyle(theme),
        splitLine: { show: false },
      },
      yAxis: {
        type: 'value',
        ...axisStyle(theme),
        axisLabel: axisLabelFmt(theme, (v: number) => pct(v, locale, 0)),
      },
      series: [
        {
          type: 'scatter',
          data: sales.map((s) => ({
            value: [s.days, s.ret],
            symbolSize: 6 + 18 * Math.sqrt(s.amountTHB / maxAmt),
            itemStyle: { color: s.ret >= 0 ? theme.positive : theme.negative, opacity: 0.75 },
          })),
          markLine: zeroLine(theme.muted),
        },
      ],
    };
  }, [sales, theme, locale, t]);
  return (
    <ChartCard
      id="exp-sales"
      title={t('exp.sales.title')}
      info={t('exp.sales.info')}
      empty={sales.length === 0 ? t('exp.sales.empty') : null}
      extra={
        sum.winRate !== null && (
          <Badge tone={sum.winRate >= 0.5 ? 'positive' : 'warn'}>
            {t('exp.sales.badge', { n: pct(sum.winRate, locale, 0), d: Math.round(sum.medianDays ?? 0) })}
          </Badge>
        )
      }
      table={() => ({
        columns: [
          t('dash.col.date'),
          t('dash.col.symbol'),
          t('exp.sales.days'),
          t('exp.sales.ret'),
          t('exp.sales.amount'),
        ],
        rows: sales.map((s) => [
          s.date,
          s.symbol,
          String(Math.round(s.days)),
          pct(s.ret, locale),
          money(s.amountTHB, locale),
        ]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={chartHeight(phone, 320)}
          label={t('exp.sales.title')}
          theme={theme}
          testId="chart-exp-sales"
        />
      )}
    </ChartCard>
  );
}
