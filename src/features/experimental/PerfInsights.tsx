import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/cn';
import { ChartCard } from '@/features/dashboard/ChartCard';
import { EChart } from '@/features/dashboard/charts/EChart';
import {
  axisLabelFmt,
  axisStyle,
  chartHeight,
  compact,
  money,
  pct,
  shadowTooltip,
  tooltipStyle,
} from '@/features/dashboard/fmt';
import { colorOf, topAndBottom } from '@/features/dashboard/widgets/types';
import { TIMING_WEEKS, type PerfAnalytics } from '@/domain/perfAnalytics';
import { mondayOf } from '@/domain/performance';
import { BENCH_COLOR, lineSeries, timeAxis, type ChartProps } from './PerfCharts';
import {
  barRadius,
  endLabel,
  LABEL_ROOM,
  legendStyle,
  signedMoney,
  signedRich,
  symbolAxis,
} from '@/features/dashboard/charts/chartStyle';

/**
 * The charts that make the wait worth it: risk figures, calendar years, drawdowns, each ticker's price with the
 * user's trades on it, contribution at market prices, "if I hadn't sold", buy timing and beta.
 */

interface InsightProps extends ChartProps {
  a: PerfAnalytics;
}

const TOP = 12;
const pctAxis = (theme: ChartProps['theme'], locale: ChartProps['locale']) => ({
  type: 'value',
  ...axisStyle(theme),
  axisLabel: axisLabelFmt(theme, (v: number) => pct(v, locale, 0)),
});
const bahtAxis = (theme: ChartProps['theme'], locale: ChartProps['locale']) => ({
  type: 'value',
  ...axisStyle(theme),
  axisLabel: axisLabelFmt(theme, (v: number) => compact(v, locale)),
});

function useSeriesName() {
  const { t } = useTranslation();
  return useCallback((s: string) => (s === 'PORTFOLIO' ? t('exp.portfolio') : t(`exp.bench.${s}`)), [t]);
}

function seriesColor(theme: ChartProps['theme'], s: string): string {
  return s === 'PORTFOLIO' ? theme.primary : (BENCH_COLOR(theme)[s] ?? theme.muted);
}

/** Return, annual rate, worst drop, volatility and beta: the portfolio against each benchmark. */
export function RiskStrip({ a, locale }: InsightProps) {
  const { t } = useTranslation();
  const name = useSeriesName();
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="exp-risk">
      {a.risk.map((x) => (
        <div
          key={x.symbol}
          className={cn(
            'rounded-card border bg-card p-4',
            x.symbol === 'PORTFOLIO' && 'border-primary/40 bg-primary/5 ring-1 ring-primary/20',
          )}
        >
          <p className="text-sm text-muted-foreground">{name(x.symbol)}</p>
          <p className={cn('num mt-1 text-3xl font-semibold', x.twr >= 0 ? 'text-positive' : 'text-negative')}>
            {pct(x.twr, locale)}
          </p>
          <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
            <dt className="text-muted-foreground">{t('exp.risk.cagr')}</dt>
            <dd className="num text-right">{pct(x.cagr, locale)}</dd>
            <dt className="text-muted-foreground">{t('exp.risk.maxDd')}</dt>
            <dd className="num text-right text-negative">{pct(x.maxDrawdown, locale)}</dd>
            <dt className="text-muted-foreground">{t('exp.risk.vol')}</dt>
            <dd className="num text-right">{pct(x.volatility, locale)}</dd>
            <dt className="text-muted-foreground">{t('exp.risk.beta')}</dt>
            <dd className="num text-right">{x.beta === null ? '–' : x.beta.toFixed(2)}</dd>
            {x.symbol === 'PORTFOLIO' && (
              <>
                <dt className="text-muted-foreground">{t('exp.risk.xirr')}</dt>
                <dd className="num text-right" data-testid="exp-xirr">
                  {pct(a.xirr, locale)}
                </dd>
              </>
            )}
          </dl>
        </div>
      ))}
      <p className="col-span-full text-xs text-muted-foreground">{t('exp.risk.note')}</p>
      <p className="col-span-full text-xs text-muted-foreground">{t('exp.risk.xirrNote')}</p>
    </div>
  );
}

/** Calendar-year returns, side by side. */
export function YearlyChart({ a, theme, locale, phone }: InsightProps) {
  const { t } = useTranslation();
  const name = useSeriesName();
  const option = useMemo(
    () => ({
      tooltip: {
        ...shadowTooltip(theme),
        valueFormatter: (v: number | null) => pct(v, locale),
      },
      legend: legendStyle(theme),
      grid: { left: 8, right: 8, top: 36, bottom: 8, containLabel: true },
      xAxis: { ...symbolAxis(theme, a.yearly.years.map(String)), axisLine: axisStyle(theme).axisLine },
      yAxis: { ...pctAxis(theme, locale), ...LABEL_ROOM },
      series: a.yearly.series.map((s) => ({
        name: name(s.symbol),
        type: 'bar',
        barMaxWidth: 32,
        barGap: '12%',
        label: { rich: signedRich(theme, theme.fg, theme.negative) },
        data: s.values.map((v) =>
          v == null
            ? null
            : {
                value: v,
                itemStyle: { color: seriesColor(theme, s.symbol), borderRadius: barRadius(v, false) },
                // Small text per bar; hidden on a phone, where four bars a year leave no room.
                label: phone ? { show: false } : { ...endLabel(v, false, () => pct(v, locale, 0)), fontSize: 10 },
              },
        ),
      })),
    }),
    [a.yearly, theme, locale, name, phone],
  );
  return (
    <ChartCard
      id="exp-yearly"
      title={t('exp.yearly.title')}
      info={t('exp.yearly.info')}
      table={() => ({
        columns: [t('exp.yearly.year'), ...a.yearly.series.map((s) => name(s.symbol))],
        rows: a.yearly.years.map((y, i) => [y, ...a.yearly.series.map((s) => pct(s.values[i] ?? null, locale))]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={chartHeight(phone, 300)}
          label={t('exp.yearly.title')}
          theme={theme}
          testId="chart-exp-yearly"
        />
      )}
    </ChartCard>
  );
}

/** How far below its last peak each line was, week by week. */
export function DrawdownChart({ a, r, theme, locale, phone }: InsightProps) {
  const { t } = useTranslation();
  const name = useSeriesName();
  const option = useMemo(
    () => ({
      tooltip: { ...tooltipStyle(theme), trigger: 'axis', valueFormatter: (v: number | null) => pct(v, locale) },
      legend: legendStyle(theme),
      grid: { left: 8, right: 16, top: 32, bottom: 8, containLabel: true },
      xAxis: timeAxis(theme),
      yAxis: { ...pctAxis(theme, locale), max: 0 },
      series: a.drawdown.map((d) =>
        lineSeries(
          name(d.symbol),
          d.values,
          r.weeks,
          seriesColor(theme, d.symbol),
          d.symbol === 'PORTFOLIO'
            ? {
                areaStyle: { color: theme.negative, opacity: 0.15 },
                lineStyle: { color: theme.negative, width: 2 },
                itemStyle: { color: theme.negative },
              }
            : { lineStyle: { color: seriesColor(theme, d.symbol), width: 1.5, opacity: 0.8 } },
        ),
      ),
    }),
    [a.drawdown, r.weeks, theme, locale, name],
  );
  return (
    <ChartCard
      id="exp-drawdown"
      title={t('exp.dd.title')}
      info={t('exp.dd.info')}
      table={() => ({
        columns: [t('dash.col.date'), ...a.drawdown.map((d) => name(d.symbol))],
        rows: r.weeks.map((w, i) => [w, ...a.drawdown.map((d) => pct(d.values[i] ?? null, locale))]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={chartHeight(phone, 300)}
          label={t('exp.dd.title')}
          theme={theme}
          testId="chart-exp-drawdown"
        />
      )}
    </ChartCard>
  );
}

type PathTrade = PerfAnalytics['paths'][number]['trades'][number];

/** Each trade filed under the week closest to its date, so hovering a week shows the trades made in it. */
function tradesByWeek(trades: PathTrade[], weeks: string[]): Map<number, PathTrade[]> {
  // Weeks are Mondays: a trade belongs to the Monday of its own week, as the performance maths files it.
  const index = new Map(weeks.map((w, i) => [w, i]));
  const out = new Map<number, PathTrade[]>();
  for (const x of trades) {
    const i = index.get(mondayOf(x.date));
    if (i !== undefined) out.set(i, [...(out.get(i) ?? []), x]);
  }
  return out;
}

const dotMarker = (color: string) =>
  `<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${color};margin-right:6px"></span>`;

/** One ticker's weekly price (today's share terms) with every own buy and sale on it. */
export function TickerPathChart({ a, r, theme, locale, phone, colors }: InsightProps) {
  const { t } = useTranslation();
  const [picked, setPicked] = useState<string | null>(null);
  const path = a.paths.find((p) => p.symbol === picked) ?? a.paths[0];
  const option = useMemo(() => {
    if (!path) return {};
    const maxAmt = Math.max(1, ...path.trades.map((x) => x.amountTHB));
    const dot = (type: 'BUY' | 'SEL') =>
      path.trades
        .filter((x) => x.type === type)
        .map((x) => ({
          value: [x.date, x.price],
          symbolSize: 7 + 18 * Math.sqrt(x.amountTHB / maxAmt),
          amount: x.amountTHB,
        }));
    const color = colorOf(colors, theme, path.symbol);
    const byWeek = tradesByWeek(path.trades, r.weeks);
    return {
      tooltip: {
        ...tooltipStyle(theme),
        trigger: 'axis',
        axisPointer: { type: 'line', snap: true },
        formatter: (ps: { seriesIndex: number; dataIndex: number; marker: string }[]) => {
          const line = ps.find((p) => p.seriesIndex === 0);
          if (!line) return '';
          const i = line.dataIndex;
          const close = path.close[i];
          const avg = path.avgCost[i];
          const head = `<b>${r.weeks[i]}</b><br/>${line.marker}${t('exp.path.price')} $${close == null ? '–' : money(close, locale)}`;
          const vs = avg == null || close == null ? '' : ` · ${t('exp.path.vsCost')} ${pct(close / avg - 1, locale)}`;
          const cost =
            avg == null ? [] : [`${dotMarker(theme.accent)}${t('exp.path.avgCost')} $${money(avg, locale)}${vs}`];
          const rows = (byWeek.get(i) ?? []).map((x) => {
            const buy = x.type === 'BUY';
            return `${dotMarker(buy ? theme.positive : theme.negative)}${t(buy ? 'exp.path.buy' : 'exp.path.sell')} · ${x.date} · $${money(x.price, locale)} · ฿${money(x.amountTHB, locale, 0)}`;
          });
          return [head, ...cost, ...rows].join('<br/>');
        },
      },
      legend: legendStyle(theme),
      grid: { left: 8, right: 16, top: 32, bottom: 8, containLabel: true },
      xAxis: timeAxis(theme),
      yAxis: { type: 'value', scale: true, ...axisStyle(theme) },
      series: [
        lineSeries(t('exp.path.price'), path.close, r.weeks, color, {
          areaStyle: { color, opacity: 0.08 },
          lineStyle: { color, width: 2 },
        }),
        // Steps at each trade: the price above this line is a paper gain, below it a paper loss.
        lineSeries(t('exp.path.avgCost'), path.avgCost, r.weeks, theme.accent, {
          step: 'end',
          lineStyle: { color: theme.accent, width: 1.5, type: 'dashed' },
          tooltip: { show: false },
        }),
        {
          name: t('exp.path.buy'),
          type: 'scatter',
          // Out of the axis tooltip: ECharts keeps only the series nearest the cursor, so a dot nearer than the
          // weekly point dropped the price line and the tooltip blinked. The formatter lists the week's trades itself.
          tooltip: { show: false },
          data: dot('BUY'),
          itemStyle: { color: theme.positive, borderColor: theme.card, borderWidth: 1.5 },
        },
        {
          name: t('exp.path.sell'),
          type: 'scatter',
          // Out of the axis tooltip: ECharts keeps only the series nearest the cursor, so a dot nearer than the
          // weekly point dropped the price line and the tooltip blinked. The formatter lists the week's trades itself.
          tooltip: { show: false },
          data: dot('SEL'),
          symbol: 'diamond',
          itemStyle: { color: theme.negative, borderColor: theme.card, borderWidth: 1.5 },
        },
      ],
    };
  }, [path, r.weeks, theme, locale, t, colors]);
  if (!path) return null;
  return (
    <ChartCard
      id="exp-path"
      title={t('exp.path.title', { symbol: path.symbol })}
      info={t('exp.path.info')}
      table={() => ({
        columns: [t('dash.col.date'), t('exp.path.side'), t('exp.path.priceUsd'), 'THB'],
        rows: path.trades.map((x) => [
          x.date,
          t(x.type === 'BUY' ? 'exp.path.buy' : 'exp.path.sell'),
          money(x.price, locale),
          money(x.amountTHB, locale),
        ]),
      })}
    >
      {(ref) => (
        <>
          <div className="mb-3 flex gap-1.5 overflow-x-auto pb-1" role="tablist" aria-label={t('exp.path.pick')}>
            {a.paths.map((p) => (
              <button
                key={p.symbol}
                type="button"
                role="tab"
                aria-selected={p.symbol === path.symbol}
                onClick={() => setPicked(p.symbol)}
                className={cn(
                  'shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition',
                  p.symbol === path.symbol ? 'border-transparent bg-primary text-primary-foreground' : 'hover:bg-muted',
                )}
              >
                {p.symbol}
              </button>
            ))}
          </div>
          <EChart
            ref={ref}
            option={option}
            height={chartHeight(phone, 340)}
            label={t('exp.path.title', { symbol: path.symbol })}
            theme={theme}
            testId="chart-exp-path"
          />
        </>
      )}
    </ChartCard>
  );
}

/** Bar thickness and row height of the per-ticker bar charts. */
const SYMBOL_BAR = 16;
const SYMBOL_ROW = 26;

function barRows<T>(all: T[]): T[] {
  return topAndBottom(all, TOP);
}

/** Gain per ticker at market prices (value now + money out − money in). */
export function ContributionChart({ a, theme, locale, phone }: InsightProps) {
  const { t } = useTranslation();
  const rows = useMemo(() => barRows(a.contribution), [a.contribution]);
  const option = useMemo(
    () => ({
      tooltip: {
        ...shadowTooltip(theme),
        valueFormatter: (v: number) => `฿${money(v, locale, 0)}`,
      },
      grid: { left: 8, right: 16, top: 8, bottom: 8, containLabel: true },
      xAxis: { ...bahtAxis(theme, locale), ...LABEL_ROOM },
      yAxis: symbolAxis(
        theme,
        rows.map((x) => x.symbol),
      ),
      series: [
        {
          type: 'bar',
          barWidth: SYMBOL_BAR,
          label: { rich: signedRich(theme) },
          data: rows.map((x) => ({
            value: x.gain,
            itemStyle: { color: x.gain >= 0 ? theme.positive : theme.negative, borderRadius: barRadius(x.gain, true) },
            label: endLabel(x.gain, true, () => signedMoney(x.gain, locale)),
          })),
        },
      ],
    }),
    [rows, theme, locale],
  );
  return (
    <ChartCard
      id="exp-contrib"
      title={t('exp.contrib.title')}
      info={t('exp.contrib.info')}
      empty={rows.length === 0 ? t('dash.empty.noHoldings') : null}
      table={() => ({
        columns: [t('dash.col.symbol'), 'THB'],
        rows: a.contribution.map((x) => [x.symbol, money(x.gain, locale)]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={Math.max(chartHeight(phone, 300), rows.length * SYMBOL_ROW + 24)}
          label={t('exp.contrib.title')}
          theme={theme}
          testId="chart-exp-contrib"
        />
      )}
    </ChartCard>
  );
}

/** Sold tickers: today's worth of the shares sold minus what the sales brought in. */
export function HindsightChart({ a, theme, locale, phone }: InsightProps) {
  const { t } = useTranslation();
  const rows = useMemo(() => barRows(a.hindsight), [a.hindsight]);
  const option = useMemo(
    () => ({
      tooltip: {
        ...shadowTooltip(theme),
        formatter: (ps: { dataIndex: number }[]) => {
          const x = rows[ps[0]!.dataIndex]!;
          return `${x.symbol}<br/>${t('exp.hind.proceeds')} ฿${money(x.proceeds, locale, 0)}<br/>${t('exp.hind.worth')} ฿${money(x.worthNow, locale, 0)}`;
        },
      },
      grid: { left: 8, right: 16, top: 8, bottom: 8, containLabel: true },
      xAxis: { ...bahtAxis(theme, locale), ...LABEL_ROOM },
      yAxis: symbolAxis(
        theme,
        rows.map((x) => x.symbol),
      ),
      series: [
        {
          type: 'bar',
          barWidth: SYMBOL_BAR,
          // Worth more now: sold too early (amber); worth less: a good sale (green).
          label: { rich: signedRich(theme, theme.accent, theme.positive) },
          data: rows.map((x) => {
            const d = x.worthNow - x.proceeds;
            return {
              value: d,
              itemStyle: { color: d > 0 ? theme.accent : theme.positive, borderRadius: barRadius(d, true) },
              label: endLabel(d, true, () => signedMoney(d, locale)),
            };
          }),
        },
      ],
    }),
    [rows, theme, locale, t],
  );
  return (
    <ChartCard
      id="exp-hindsight"
      title={t('exp.hind.title')}
      info={t('exp.hind.info')}
      empty={rows.length === 0 ? t('dash.empty.noSells') : null}
      table={() => ({
        columns: [t('dash.col.symbol'), t('exp.hind.proceeds'), t('exp.hind.worth')],
        rows: a.hindsight.map((x) => [x.symbol, money(x.proceeds, locale), money(x.worthNow, locale)]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={Math.max(chartHeight(phone, 300), rows.length * SYMBOL_ROW + 24)}
          label={t('exp.hind.title')}
          theme={theme}
          testId="chart-exp-hindsight"
        />
      )}
    </ChartCard>
  );
}

/** Each buy: how the ticker did over the next quarter, minus QQQ over the same weeks. */
export function TimingChart({ a, theme, locale, phone, colors }: InsightProps) {
  const { t } = useTranslation();
  const pts = a.timing;
  const total = pts.reduce((s, p) => s + p.amountTHB, 0);
  const beat = pts.filter((p) => p.ret > p.bench);
  const share = pts.length ? beat.length / pts.length : null;
  const moneyShare = total > 0 ? beat.reduce((s, p) => s + p.amountTHB, 0) / total : null;
  const option = useMemo(() => {
    const maxAmt = Math.max(1, ...pts.map((p) => p.amountTHB));
    return {
      tooltip: {
        ...tooltipStyle(theme),
        formatter: (p: { dataIndex: number }) => {
          const x = pts[p.dataIndex]!;
          return `${x.symbol} · ${x.date}<br/>${t('exp.timing.ret')} ${pct(x.ret, locale)} · QQQ ${pct(x.bench, locale)}<br/>฿${money(x.amountTHB, locale, 0)}`;
        },
      },
      grid: { left: 8, right: 16, top: 16, bottom: 8, containLabel: true },
      xAxis: timeAxis(theme),
      yAxis: pctAxis(theme, locale),
      series: [
        {
          type: 'scatter',
          data: pts.map((p) => ({
            value: [p.date, p.ret - p.bench],
            symbolSize: 5 + 16 * Math.sqrt(p.amountTHB / maxAmt),
            itemStyle: { color: colorOf(colors, theme, p.symbol), opacity: 0.75 },
          })),
          markLine: {
            silent: true,
            symbol: 'none',
            label: { show: false },
            lineStyle: { color: theme.muted },
            data: [{ yAxis: 0 }],
          },
        },
      ],
    };
  }, [pts, theme, locale, t, colors]);
  return (
    <ChartCard
      id="exp-timing"
      title={t('exp.timing.title')}
      info={t('exp.timing.info', { weeks: TIMING_WEEKS })}
      empty={pts.length === 0 ? t('exp.timing.empty') : null}
      extra={
        share !== null && (
          <Badge tone={share >= 0.5 ? 'positive' : 'warn'}>
            {t('exp.timing.badge', { n: pct(share, locale, 0), m: pct(moneyShare, locale, 0) })}
          </Badge>
        )
      }
      table={() => ({
        columns: [t('dash.col.date'), t('dash.col.symbol'), 'THB', t('exp.timing.ret'), 'QQQ'],
        rows: pts.map((p) => [p.date, p.symbol, money(p.amountTHB, locale), pct(p.ret, locale), pct(p.bench, locale)]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={chartHeight(phone, 300)}
          label={t('exp.timing.title')}
          theme={theme}
          testId="chart-exp-timing"
        />
      )}
    </ChartCard>
  );
}

/** Weekly returns: portfolio against QQQ, with the fitted line (slope = beta). */
export function BetaChart({ a, theme, locale, phone }: InsightProps) {
  const { t } = useTranslation();
  const { points, beta, alpha, r2 } = a.beta;
  const option = useMemo(() => {
    const xs = points.map((p) => p[0]);
    const lo = Math.min(0, ...xs);
    const hi = Math.max(0, ...xs);
    return {
      tooltip: {
        ...tooltipStyle(theme),
        formatter: (p: { value: [number, number] }) =>
          `QQQ ${pct(p.value[0], locale)} · ${t('exp.portfolio')} ${pct(p.value[1], locale)}`,
      },
      grid: { left: 8, right: 16, top: 16, bottom: 24, containLabel: true },
      xAxis: {
        ...pctAxis(theme, locale),
        name: 'QQQ',
        nameLocation: 'middle',
        nameGap: 24,
        nameTextStyle: { color: theme.muted },
      },
      yAxis: pctAxis(theme, locale),
      series: [
        { type: 'scatter', data: points, symbolSize: 6, itemStyle: { color: theme.primary, opacity: 0.55 } },
        ...(beta !== null && alpha !== null
          ? [
              {
                type: 'line',
                symbol: 'none',
                silent: true,
                data: [
                  [lo, alpha + beta * lo],
                  [hi, alpha + beta * hi],
                ],
                lineStyle: { color: theme.accent, width: 2 },
              },
            ]
          : []),
      ],
    };
  }, [points, beta, alpha, theme, locale, t]);
  return (
    <ChartCard
      id="exp-beta"
      title={t('exp.beta.title')}
      info={t('exp.beta.info')}
      empty={beta === null ? t('exp.beta.empty') : null}
      extra={beta !== null && <Badge>{t('exp.beta.badge', { beta: beta.toFixed(2), r2: (r2 ?? 0).toFixed(2) })}</Badge>}
      table={() => ({
        columns: ['QQQ', t('exp.portfolio')],
        rows: points.map(([q, p]) => [pct(q, locale), pct(p, locale)]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={chartHeight(phone, 300)}
          label={t('exp.beta.title')}
          theme={theme}
          testId="chart-exp-beta"
        />
      )}
    </ChartCard>
  );
}
