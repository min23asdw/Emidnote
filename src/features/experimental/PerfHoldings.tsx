import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ChartCard } from '@/features/dashboard/ChartCard';
import { EChart } from '@/features/dashboard/charts/EChart';
import { axisLabelFmt, axisStyle, chartHeight, compact, money, tooltipStyle } from '@/features/dashboard/fmt';
import type { ChartTheme } from '@/features/dashboard/charts/theme';
import { colorOf } from '@/features/dashboard/widgets/types';
import type { PerfAnalytics } from '@/domain/perfAnalytics';
import { timeAxis, type ChartProps } from './PerfCharts';
import { useSplitMarkLine } from './useSplitMarkLine';
import { legendStyle } from '@/features/dashboard/charts/chartStyle';
import { CAPITAL_TOP, CapitalBulletCard } from '@/features/dashboard/charts/CapitalBullet';

/**
 * Per-ticker views over time: each ticker's gain week by week, and what went into each ticker against what came back
 * plus what is still held.
 */

/** Tickers drawn by name on the gain chart: the largest gains and losses at the last week. */
const GAIN_TOP = 8;

interface GainLine {
  symbol: string;
  /** null before the ticker's first trade, so a line starts where the ticker does. */
  values: (number | null)[];
}

/** The GAIN_TOP tickers with the largest gain or loss now, each from its first trade on. */
export function gainLines(gainBySymbol: Readonly<Record<string, readonly number[]>>, top = GAIN_TOP): GainLine[] {
  return Object.entries(gainBySymbol)
    .map(([symbol, g]) => {
      const first = g.findIndex((v) => Math.abs(v) > 1e-6);
      const start = first < 0 ? g.length : Math.max(0, first - 1);
      return { symbol, values: g.map((v, i) => (i < start ? null : v)), last: g.at(-1) ?? 0 };
    })
    .filter((x) => x.values.some((v) => v !== null))
    .sort((a, b) => Math.abs(b.last) - Math.abs(a.last) || a.symbol.localeCompare(b.symbol))
    .slice(0, top)
    .map(({ symbol, values }) => ({ symbol, values }));
}

/** The zero line, then any split lines: one markLine, as a series carries only one. */
function zeroAndSplits(theme: ChartTheme, splitLine: ReturnType<typeof useSplitMarkLine>) {
  const zero = {
    yAxis: 0,
    lineStyle: { color: theme.muted, type: 'solid', width: 1 },
    label: { show: false },
    tooltip: { show: false },
  };
  return { silent: !splitLine, symbol: 'none', ...splitLine, data: [zero, ...(splitLine?.data ?? [])] };
}

/** Each ticker's gain in THB week by week: value then + money taken out − money put in. */
export function GainByTickerChart({ r, theme, locale, phone, colors }: ChartProps) {
  const { t } = useTranslation();
  const lines = useMemo(() => gainLines(r.gainBySymbol), [r.gainBySymbol]);
  const shown = useMemo(() => lines.map((l) => l.symbol), [lines]);
  const splitLine = useSplitMarkLine(shown, r.weeks, theme);
  const option = useMemo(
    () => ({
      tooltip: {
        ...tooltipStyle(theme),
        trigger: 'axis',
        formatter: (
          ps: { seriesName: string; dataIndex: number; marker: string; value: [string, number | null] }[],
        ) => {
          const i = ps[0]?.dataIndex ?? 0;
          const rows = ps
            .filter((p) => p.value[1] !== null)
            .sort((a, b) => b.value[1]! - a.value[1]!)
            .map((p) => `${p.marker}${p.seriesName}: ฿${money(p.value[1]!, locale, 0)}`);
          return [`<b>${r.weeks[i]}</b>`, ...rows].join('<br/>');
        },
      },
      legend: legendStyle(theme, { type: 'scroll' }),
      grid: { left: 8, right: 16, top: 32, bottom: 8, containLabel: true },
      xAxis: timeAxis(theme),
      yAxis: {
        type: 'value',
        ...axisStyle(theme),
        axisLabel: axisLabelFmt(theme, (v: number) => compact(v, locale)),
      },
      series: lines.map((l, k) => {
        const color = colorOf(colors, theme, l.symbol);
        return {
          name: l.symbol,
          type: 'line',
          symbol: 'none',
          connectNulls: false,
          data: r.weeks.map((w, i) => [w, l.values[i]]),
          lineStyle: { color, width: 2 },
          itemStyle: { color },
          emphasis: { focus: 'series' },
          // The zero line (above it the ticker has made money, below it lost) and the stock splits of the drawn
          // tickers (the price is raw, so a split reads as a jump without them) share the first series' markLine.
          ...(k === 0 ? { markLine: zeroAndSplits(theme, splitLine) } : {}),
        };
      }),
    }),
    [lines, r.weeks, theme, locale, colors, splitLine],
  );
  return (
    <ChartCard
      id="exp-gain"
      title={t('exp.gain.title')}
      info={t('exp.gain.info', { n: GAIN_TOP })}
      empty={lines.length === 0 ? t('dash.empty.noHoldings') : null}
      table={() => ({
        columns: [t('dash.col.date'), ...lines.map((l) => l.symbol)],
        rows: r.weeks.map((w, i) => [w, ...lines.map((l) => (l.values[i] == null ? '' : money(l.values[i]!, locale)))]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={chartHeight(phone, 340)}
          label={t('exp.gain.title')}
          theme={theme}
          testId="chart-exp-gain"
        />
      )}
    </ChartCard>
  );
}

/** Per ticker: THB bought, against THB the sales brought in plus what is still held is worth now (market prices). */
export function CapitalChart({ a, theme, locale, phone }: ChartProps & { a: PerfAnalytics }) {
  const { t } = useTranslation();
  return (
    <CapitalBulletCard
      all={a.capital}
      id="exp-capital"
      title={t('exp.capital.title')}
      info={t('exp.capital.info', { n: CAPITAL_TOP })}
      testId="chart-exp-capital"
      theme={theme}
      locale={locale}
      phone={phone}
    />
  );
}
