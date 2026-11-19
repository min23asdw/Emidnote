import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { ChartCard } from '@/features/dashboard/ChartCard';
import { EChart } from '@/features/dashboard/charts/EChart';
import { axisLabelFmt, axisStyle, chartHeight, pct, shadowTooltip, tooltipStyle } from '@/features/dashboard/fmt';
import { colorOf } from '@/features/dashboard/widgets/types';
import type { PerfAnalytics } from '@/domain/perfAnalytics';
import { averageWeights, chaseView, correlationView, riskReturnView, LOOKBACK_WEEKS } from '@/domain/perfRisk';
import type { ChartProps } from './PerfCharts';

/**
 * Risk charts on the weekly market prices: how the biggest holdings move together, whether buys follow rises or
 * dips, and volatility against return per ticker.
 */

interface RiskProps extends ChartProps {
  a: PerfAnalytics;
}

const pctAxis = (theme: ChartProps['theme'], locale: ChartProps['locale'], name?: string) => ({
  type: 'value',
  name,
  nameLocation: 'middle',
  nameGap: 32,
  nameTextStyle: { color: theme.muted },
  ...axisStyle(theme),
  axisLabel: axisLabelFmt(theme, (v: number) => pct(v, locale, 0)),
});

/**
 * Chart coordinates of a risk/return point. Log mode plots volatility and 1 + return (the growth factor) on log
 * axes, so a halving and a doubling sit the same distance from 0%; points that cannot be logged are dropped.
 */
export function rrCoords(vol: number, ret: number, log: boolean): [number, number] | null {
  if (!log) return [vol, ret];
  return vol > 0 && 1 + ret > 0 ? [vol, 1 + ret] : null;
}

/** Back from a chart y to the return it stands for. */
export const rrReturn = (y: number, log: boolean) => (log ? y - 1 : y);

const logAxis = (theme: ChartProps['theme'], fmt: (v: number) => string, name: string) => ({
  type: 'log',
  logBase: 10,
  name,
  nameLocation: 'middle',
  nameGap: 32,
  nameTextStyle: { color: theme.muted },
  ...axisStyle(theme),
  axisLabel: axisLabelFmt(theme, fmt),
});

const fix2 = (v: number | null) => (v === null ? '–' : v.toFixed(2));

/** #7 Correlation of weekly returns between the biggest holdings, each cell labelled; plus the effective N. */
export function CorrelationChart({ a, r, theme, phone }: RiskProps) {
  const { t } = useTranslation();
  const v = useMemo(() => correlationView(a.paths, averageWeights(r)), [a.paths, r]);
  const n = v.symbols.length;
  const option = useMemo(() => {
    const cells: [number, number, number | '-'][] = [];
    v.matrix.forEach((row, y) => row.forEach((c, x) => cells.push([x, y, c ?? '-'])));
    return {
      tooltip: {
        ...tooltipStyle(theme),
        formatter: (p: { value: [number, number, number | '-'] }) =>
          `${v.symbols[p.value[1]]} × ${v.symbols[p.value[0]]}<br/>${p.value[2] === '-' ? t('exp.corr.few') : fix2(p.value[2])}`,
      },
      grid: { left: 8, right: 8, top: 8, bottom: 8, containLabel: true },
      xAxis: { type: 'category', data: v.symbols, ...axisStyle(theme), splitArea: { show: false } },
      yAxis: { type: 'category', data: v.symbols, inverse: true, ...axisStyle(theme) },
      visualMap: {
        show: false,
        min: -1,
        max: 1,
        dimension: 2,
        // Diverging, centred on 0; blue and vermilion stay apart for colour-blind readers and every cell has its number.
        inRange: { color: [theme.palette[0]!, theme.card, theme.palette[5]!] },
      },
      series: [
        {
          type: 'heatmap',
          data: cells,
          label: {
            show: !phone || n <= 6,
            color: theme.fg,
            fontSize: 10,
            formatter: (p: { value: [number, number, number | '-'] }) => (p.value[2] === '-' ? '' : fix2(p.value[2])),
          },
          itemStyle: { borderColor: theme.border, borderWidth: 1 },
        },
      ],
    };
  }, [v, n, theme, phone, t]);
  return (
    <ChartCard
      id="exp-corr"
      title={t('exp.corr.title')}
      info={t('exp.corr.info')}
      empty={n < 2 ? t('exp.corr.empty') : null}
      className="col-span-full lg:col-span-6"
      extra={
        v.effectiveN !== null &&
        v.invHhi !== null && (
          <Badge tone={v.effectiveN >= v.invHhi * 0.75 ? 'positive' : 'warn'}>
            {t('exp.corr.badge', { n: v.effectiveN.toFixed(1), m: v.invHhi.toFixed(1) })}
          </Badge>
        )
      }
      table={() => ({
        columns: ['', ...v.symbols],
        rows: v.symbols.map((s, i) => [s, ...v.matrix[i]!.map(fix2)]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={Math.max(240, 60 + n * (phone ? 30 : 38))}
          label={t('exp.corr.title')}
          theme={theme}
          testId="chart-exp-corr"
        />
      )}
    </ChartCard>
  );
}

/** A histogram bin's range; the end bins catch everything beyond the edge. */
function binLabel(b: { from: number; to: number }, i: number, n: number, locale: ChartProps['locale']): string {
  const f = (x: number) => pct(x, locale, 0);
  return i === 0 ? `<${f(b.to)}` : i === n - 1 ? `>${f(b.from)}` : `${f(b.from)}…${f(b.to)}`;
}

/** #8 Return over the 4 full weeks before each buy: bought after a fall or after a rise. */
export function ChaseChart({ a, r, theme, locale, phone }: RiskProps) {
  const { t } = useTranslation();
  const v = useMemo(() => chaseView(a.paths, r.weeks), [a.paths, r.weeks]);
  const option = useMemo(() => {
    const cats = v.bins.map((b, i) => binLabel(b, i, v.bins.length, locale));
    const series = (name: string, rise: boolean, color: string) => ({
      name,
      type: 'bar',
      stack: 'buys',
      barCategoryGap: '8%',
      data: v.bins.map((b) => (rise === b.from >= 0 && b.count > 0 ? b.count : null)),
      itemStyle: {
        color,
        ...(rise ? { decal: { symbol: 'rect', dashArrayX: [1, 0], dashArrayY: [2, 4], color: theme.card } } : {}),
      },
      label: { show: true, position: 'top', color: theme.fg, fontSize: 10 },
    });
    return {
      tooltip: { ...shadowTooltip(theme), valueFormatter: (x: number | null) => (x === null ? '' : String(x)) },
      legend: { top: 0, textStyle: { color: theme.fg } },
      grid: { left: 8, right: 8, top: 32, bottom: 8, containLabel: true },
      xAxis: {
        type: 'category',
        data: cats,
        ...axisStyle(theme),
        axisLabel: { ...axisStyle(theme).axisLabel, rotate: phone ? 60 : 0, fontSize: 10 },
      },
      yAxis: { type: 'value', minInterval: 1, ...axisStyle(theme) },
      series: [
        series(t('exp.chase.dip'), false, theme.palette[0]!),
        series(t('exp.chase.rise'), true, theme.palette[5]!),
      ],
    };
  }, [v, theme, locale, phone, t]);
  return (
    <ChartCard
      id="exp-chase"
      title={t('exp.chase.title')}
      info={t('exp.chase.info', { weeks: LOOKBACK_WEEKS })}
      empty={v.buys.length === 0 ? t('exp.chase.empty', { weeks: LOOKBACK_WEEKS }) : null}
      className="col-span-full lg:col-span-6"
      extra={
        v.shareUp !== null && (
          <Badge tone="neutral">
            {t('exp.chase.badge', { n: v.buys.length, up: pct(v.shareUp, locale, 0), med: pct(v.median, locale, 1) })}
          </Badge>
        )
      }
      table={() => ({
        columns: [t('exp.chase.range'), t('exp.chase.count')],
        rows: v.bins.map((b, i) => [binLabel(b, i, v.bins.length, locale), b.count]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={chartHeight(phone, 300)}
          label={t('exp.chase.title')}
          theme={theme}
          testId="chart-exp-chase"
        />
      )}
    </ChartCard>
  );
}

/** #9 Volatility against annualised return per ticker (size = weight), with the portfolio and QQQ as references. */
export function RiskReturnChart({ a, r, theme, locale, phone, colors }: RiskProps) {
  const { t } = useTranslation();
  const pts = useMemo(() => riskReturnView(a.paths, r, averageWeights(r)), [a.paths, r]);
  const [log, setLog] = useState(true);
  const option = useMemo(() => {
    const at = (p: { vol: number; ret: number }) => rrCoords(p.vol, p.ret, log);
    const tickers = pts.filter((p) => p.kind === 'ticker');
    const maxW = Math.max(0.01, ...tickers.map((p) => p.weight));
    const topLabels = new Set(
      [...tickers]
        .sort((x, y) => y.weight - x.weight)
        .slice(0, phone ? 5 : 8)
        .map((p) => p.symbol),
    );
    const ref = (kind: 'portfolio' | 'bench', name: string, symbol: string, color: string) => ({
      name,
      type: 'scatter',
      symbol,
      symbolSize: 16,
      data: pts.filter((p) => p.kind === kind && at(p)).map((p) => ({ value: at(p)!, name: p.symbol })),
      itemStyle: { color, borderColor: theme.fg, borderWidth: 1.5 },
      label: {
        show: true,
        formatter: (x: { name: string }) => x.name,
        position: 'right',
        color: theme.fg,
        fontSize: 11,
      },
      z: 5,
    });
    return {
      tooltip: {
        ...tooltipStyle(theme),
        formatter: (p: { name: string; value: [number, number] }) =>
          `${p.name}<br/>${t('exp.rr.vol')} ${pct(p.value[0], locale)}<br/>${t('exp.rr.ret')} ${pct(rrReturn(p.value[1], log), locale)}`,
      },
      legend: { top: 0, textStyle: { color: theme.fg } },
      grid: { left: 8, right: 24, top: 32, bottom: 28, containLabel: true },
      xAxis: log
        ? logAxis(theme, (v: number) => pct(v, locale, 0), t('exp.rr.vol'))
        : pctAxis(theme, locale, t('exp.rr.vol')),
      yAxis: log
        ? logAxis(theme, (v: number) => pct(v - 1, locale, 0), t('exp.rr.ret'))
        : pctAxis(theme, locale, t('exp.rr.ret')),
      series: [
        {
          name: t('exp.rr.tickers'),
          type: 'scatter',
          data: tickers
            .filter((p) => at(p))
            .map((p) => ({
              name: p.symbol,
              value: at(p)!,
              symbolSize: 8 + 26 * Math.sqrt(p.weight / maxW),
              itemStyle: { color: colorOf(colors, theme, p.symbol), opacity: 0.8 },
              label: { show: topLabels.has(p.symbol) },
            })),
          label: { formatter: (x: { name: string }) => x.name, position: 'top', color: theme.fg, fontSize: 10 },
          labelLayout: { hideOverlap: true },
          markLine: {
            silent: true,
            symbol: 'none',
            label: { show: false },
            lineStyle: { color: theme.muted },
            // The 0% line: a growth factor of 1 on the log axis.
            data: [{ yAxis: log ? 1 : 0 }],
          },
        },
        ref('portfolio', t('exp.portfolio'), 'diamond', theme.primary),
        ref('bench', 'QQQ', 'triangle', theme.accent),
      ],
    };
  }, [pts, theme, locale, phone, t, colors, log]);
  const tickers = pts.filter((p) => p.kind === 'ticker');
  return (
    <ChartCard
      id="exp-rr"
      title={t('exp.rr.title')}
      info={t('exp.rr.info')}
      empty={tickers.length === 0 ? t('exp.rr.empty') : null}
      className="col-span-full"
      extra={
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <input type="checkbox" checked={log} onChange={(e) => setLog(e.target.checked)} data-testid="exp-rr-log" />
          {t('exp.rr.log')}
        </label>
      }
      table={() => ({
        columns: [t('dash.col.symbol'), t('exp.rr.vol'), t('exp.rr.ret'), t('exp.rr.weight'), t('exp.rr.weeks')],
        rows: pts.map((p) => [p.symbol, pct(p.vol, locale), pct(p.ret, locale), pct(p.weight, locale), p.weeks]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={chartHeight(phone, 360)}
          label={t('exp.rr.title')}
          theme={theme}
          testId="chart-exp-rr"
        />
      )}
    </ChartCard>
  );
}
