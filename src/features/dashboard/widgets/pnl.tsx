import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { ChartCard } from '../ChartCard';
import { EChart } from '../charts/EChart';
import { axisStyle, chartHeight, compact, currencySymbol, money, monthLabel, pct, tooltipStyle } from '../fmt';
import { sectorColor } from '@/features/colors/tickerColors';
import { colorOf, type WidgetProps } from './types';

/**
 * Profit and trading-behaviour charts computed offline from the cost lots (model `pnl`). Unrealized figures are
 * valued with the latest monthly statement price or the last own trade price; a badge always says which.
 */

const TOP = 12;
/** The scatter's y axis is cut here; points beyond sit on the edge (a 10× winner would flatten everything else). */
const Y_MIN = -1;
const Y_MAX = 3;

function PriceBadge({ m }: Pick<WidgetProps, 'm'>) {
  const { t } = useTranslation();
  const p = m.pnl.prices;
  if (p.statement + p.lastTrade === 0) return null;
  return (
    <Badge tone={p.lastTrade > 0 ? 'warn' : 'neutral'} data-testid="pnl-price-source">
      {p.statementAsOf
        ? t('dash.pnl.priceStatement', { date: p.statementAsOf, n: p.statement, last: p.lastTrade })
        : t('dash.pnl.priceLastTrade')}
    </Badge>
  );
}

const signColor = (theme: WidgetProps['theme'], v: number) => (v >= 0 ? theme.positive : theme.negative);

/** Who made money and who lost it: realized + unrealized per ticker, the best and the worst 12. */
export function TickerPnlWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  const sym = currencySymbol(m.currency);
  const all = m.pnl.tickers;
  const rows = useMemo(
    () => (all.length <= TOP * 2 ? all : [...all.slice(0, TOP), ...all.slice(-TOP)]).slice().reverse(),
    [all],
  );
  const option = useMemo(
    () => ({
      tooltip: {
        ...tooltipStyle(theme),
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        valueFormatter: (v: number) => `${sym}${money(v, locale)}`,
      },
      legend: { top: 0, textStyle: { color: theme.fg } },
      grid: { left: 8, right: 16, top: 28, bottom: 8, containLabel: true },
      xAxis: {
        type: 'value',
        ...axisStyle(theme),
        axisLabel: { ...axisStyle(theme).axisLabel, formatter: (v: number) => compact(v, locale) },
      },
      yAxis: { type: 'category', data: rows.map((r) => r.symbol), ...axisStyle(theme) },
      series: [
        {
          name: t('dash.pnl.realized'),
          type: 'bar',
          stack: 'pnl',
          data: rows.map((r) => r.realized),
          itemStyle: { color: theme.primary },
        },
        {
          name: t('dash.pnl.unrealized'),
          type: 'bar',
          stack: 'pnl',
          data: rows.map((r) => r.unrealized),
          itemStyle: { color: theme.accent },
        },
      ],
    }),
    [rows, theme, locale, sym, t],
  );
  return (
    <ChartCard
      id="ticker-pnl"
      title={t('dash.pnl.tickers.title')}
      info={t('dash.pnl.tickers.info')}
      empty={all.length === 0 ? t('dash.empty.noHoldings') : null}
      className="col-span-full lg:col-span-6"
      extra={<PriceBadge m={m} />}
      table={() => ({
        columns: [t('dash.col.symbol'), t('dash.pnl.realized'), t('dash.pnl.unrealized'), t('dash.pnl.total')],
        rows: all.map((r) => [
          r.symbol,
          money(r.realized, locale),
          money(r.unrealized, locale),
          money(r.total, locale),
        ]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={Math.max(chartHeight(phone, 320), rows.length * 18 + 40)}
          label={t('dash.pnl.tickers.title')}
          theme={theme}
          testId="chart-ticker-pnl"
        />
      )}
    </ChartCard>
  );
}

/** Return per theme (sector): total P&L ÷ money bought in it. */
export function ThemeReturnWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  const name = useCallback((s: string) => t(`dash.sector.${s}`), [t]);
  const rows = useMemo(
    () => m.pnl.themes.filter((x) => x.returnPct !== null).sort((a, b) => a.returnPct! - b.returnPct!),
    [m.pnl.themes],
  );
  const option = useMemo(
    () => ({
      tooltip: {
        ...tooltipStyle(theme),
        formatter: (p: { dataIndex: number }) => {
          const r = rows[p.dataIndex]!;
          return `${name(r.name)}<br/>${pct(r.returnPct, locale)} · ${currencySymbol(m.currency)}${money(r.total, locale)}`;
        },
      },
      grid: { left: 8, right: 16, top: 8, bottom: 8, containLabel: true },
      xAxis: {
        type: 'value',
        ...axisStyle(theme),
        axisLabel: { ...axisStyle(theme).axisLabel, formatter: (v: number) => pct(v, locale, 0) },
      },
      yAxis: { type: 'category', data: rows.map((r) => name(r.name)), ...axisStyle(theme) },
      series: [
        {
          type: 'bar',
          data: rows.map((r) => ({ value: r.returnPct, itemStyle: { color: signColor(theme, r.returnPct!) } })),
        },
      ],
    }),
    [rows, theme, locale, name, m.currency],
  );
  return (
    <ChartCard
      id="theme-return"
      title={t('dash.pnl.themeReturn.title')}
      info={t('dash.pnl.themeReturn.info')}
      empty={rows.length === 0 ? t('dash.empty.noBuys') : null}
      className="col-span-full lg:col-span-6"
      table={() => ({
        columns: [t('dash.pnl.theme'), t('dash.pnl.bought'), t('dash.pnl.total'), t('dash.pnl.return')],
        rows: rows.map((r) => [
          name(r.name),
          money(r.bought, locale),
          money(r.total, locale),
          pct(r.returnPct, locale),
        ]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={Math.max(chartHeight(phone, 280), rows.length * 26 + 20)}
          label={t('dash.pnl.themeReturn.title')}
          theme={theme}
          testId="chart-theme-return"
        />
      )}
    </ChartCard>
  );
}

/** Weight of each theme (sector) in what is held now, by value. */
export function ThemeWeightWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  const name = useCallback((s: string) => t(`dash.sector.${s}`), [t]);
  const rows = useMemo(() => m.pnl.themes.filter((x) => x.value > 0), [m.pnl.themes]);
  const total = rows.reduce((s, r) => s + r.value, 0);
  const option = useMemo(
    () => ({
      tooltip: {
        ...tooltipStyle(theme),
        formatter: (p: { name: string; value: number; percent: number }) =>
          `${p.name}<br/>${currencySymbol(m.currency)}${money(p.value, locale)} · ${pct(p.percent / 100, locale)}`,
      },
      series: [
        {
          type: 'pie',
          radius: phone ? ['38%', '62%'] : ['45%', '70%'],
          itemStyle: { borderColor: theme.card, borderWidth: 2 },
          // Name over percent: on one line ECharts cut the sector names short on a phone ("เทคโ…").
          label: { color: theme.fg, fontSize: 11, formatter: '{b}\n{d}%' },
          labelLine: { length: 8, length2: 8 },
          // Same as the breakdown pies: no label on slivers, and labels never drawn over each other.
          minShowLabelAngle: 8,
          avoidLabelOverlap: true,
          labelLayout: { hideOverlap: true, moveOverlap: 'shiftY' },
          data: rows.map((r) => ({ name: name(r.name), value: r.value, itemStyle: { color: sectorColor(r.name) } })),
        },
      ],
    }),
    [rows, theme, locale, phone, name, m.currency],
  );
  return (
    <ChartCard
      id="theme-weight"
      title={t('dash.pnl.themeWeight.title')}
      info={t('dash.pnl.themeWeight.info')}
      empty={rows.length === 0 ? t('dash.empty.noHoldings') : null}
      className="col-span-full lg:col-span-6"
      extra={<PriceBadge m={m} />}
      table={() => ({
        columns: [t('dash.pnl.theme'), t('dash.pnl.value'), t('dash.col.weight')],
        rows: rows.map((r) => [name(r.name), money(r.value, locale), pct(total > 0 ? r.value / total : null, locale)]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={chartHeight(phone, 280)}
          label={t('dash.pnl.themeWeight.title')}
          theme={theme}
          testId="chart-theme-weight"
        />
      )}
    </ChartCard>
  );
}

/** Each held ticker's price vs its average cost (trade currency), best first. */
export function HeldReturnWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  const rows = useMemo(
    () =>
      m.pnl.held
        .filter((h) => h.returnPct !== null)
        .slice()
        .reverse(),
    [m.pnl.held],
  );
  const option = useMemo(
    () => ({
      tooltip: {
        ...tooltipStyle(theme),
        formatter: (p: { dataIndex: number }) => {
          const r = rows[p.dataIndex]!;
          return `${r.symbol}<br/>${pct(r.returnPct, locale)} · ${currencySymbol(m.currency)}${money(r.value, locale)}`;
        },
      },
      grid: { left: 8, right: 16, top: 8, bottom: 8, containLabel: true },
      xAxis: {
        type: 'value',
        ...axisStyle(theme),
        axisLabel: { ...axisStyle(theme).axisLabel, formatter: (v: number) => pct(v, locale, 0) },
      },
      yAxis: { type: 'category', data: rows.map((r) => r.symbol), ...axisStyle(theme) },
      series: [
        {
          type: 'bar',
          data: rows.map((r) => ({ value: r.returnPct, itemStyle: { color: signColor(theme, r.returnPct!) } })),
        },
      ],
    }),
    [rows, theme, locale, m.currency],
  );
  return (
    <ChartCard
      id="held-return"
      title={t('dash.pnl.held.title')}
      info={t('dash.pnl.held.info')}
      empty={rows.length === 0 ? t('dash.empty.noHoldings') : null}
      className="col-span-full lg:col-span-6"
      extra={<PriceBadge m={m} />}
      table={() => ({
        columns: [
          t('dash.col.symbol'),
          t('dash.pnl.value'),
          t('dash.pnl.cost'),
          t('dash.pnl.return'),
          t('dash.pnl.source'),
        ],
        rows: m.pnl.held.map((r) => [
          r.symbol,
          money(r.value, locale),
          money(r.cost, locale),
          pct(r.returnPct, locale),
          `${t(`dash.pnl.sources.${r.priceSource}`)} ${r.priceAsOf}`.trim(),
        ]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={Math.max(chartHeight(phone, 280), rows.length * 18 + 20)}
          label={t('dash.pnl.held.title')}
          theme={theme}
          testId="chart-held-return"
        />
      )}
    </ChartCard>
  );
}

/** Realized gain per month (sales vs their FIFO cost). */
export function MonthlyRealizedWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  const r = m.pnl.monthlyRealized;
  const sym = currencySymbol(m.currency);
  const option = useMemo(
    () => ({
      tooltip: {
        ...tooltipStyle(theme),
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (ps: { dataIndex: number }[]) => {
          const i = ps[0]!.dataIndex;
          return `${monthLabel(r.months[i]!, locale)}<br/>${sym}${money(r.gain[i]!, locale)} · ${t('dash.pnl.sellCount', { n: r.count[i] })}`;
        },
      },
      grid: { left: 8, right: 8, top: 16, bottom: 8, containLabel: true },
      xAxis: { type: 'category', data: r.months.map((x) => monthLabel(x, locale)), ...axisStyle(theme) },
      yAxis: {
        type: 'value',
        ...axisStyle(theme),
        axisLabel: { ...axisStyle(theme).axisLabel, formatter: (v: number) => compact(v, locale) },
      },
      series: [{ type: 'bar', data: r.gain.map((v) => ({ value: v, itemStyle: { color: signColor(theme, v) } })) }],
    }),
    [r, theme, locale, sym, t],
  );
  return (
    <ChartCard
      id="monthly-realized"
      title={t('dash.pnl.monthly.title', { ccy: m.currency })}
      info={t('dash.pnl.monthly.info')}
      empty={m.pnl.sells.length === 0 ? t('dash.empty.noSells') : null}
      className="col-span-full lg:col-span-6"
      table={() => ({
        columns: [t('dash.col.month'), t('dash.pnl.realized'), t('dash.pnl.sells')],
        rows: r.months.map((x, i) => [monthLabel(x, locale), money(r.gain[i]!, locale), r.count[i]!]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={chartHeight(phone, 280)}
          label={t('dash.pnl.monthly.title', { ccy: m.currency })}
          theme={theme}
          testId="chart-monthly-realized"
        />
      )}
    </ChartCard>
  );
}

/** Every sale: days held (x, log) vs return (y), dot size by cost. */
export function SellScatterWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  const sells = m.pnl.sells;
  const sym = currencySymbol(m.currency);
  const maxCost = Math.max(1, ...sells.map((s) => Math.abs(s.cost)));
  const option = useMemo(
    () => ({
      tooltip: {
        ...tooltipStyle(theme),
        formatter: (p: { dataIndex: number }) => {
          const s = sells.filter((x) => x.returnPct !== null)[p.dataIndex]!;
          return `${s.symbol} · ${s.date}<br/>${t('dash.pnl.days', { n: s.days })} · ${pct(s.returnPct, locale)}<br/>${sym}${money(s.gain, locale)}`;
        },
      },
      grid: { left: 8, right: 16, top: 16, bottom: 24, containLabel: true },
      xAxis: {
        type: 'log',
        min: 1,
        name: t('dash.pnl.daysAxis'),
        nameLocation: 'middle',
        nameGap: 24,
        nameTextStyle: { color: theme.muted },
        ...axisStyle(theme),
      },
      yAxis: {
        type: 'value',
        min: Y_MIN,
        max: Y_MAX,
        ...axisStyle(theme),
        axisLabel: { ...axisStyle(theme).axisLabel, formatter: (v: number) => pct(v, locale, 0) },
      },
      series: [
        {
          type: 'scatter',
          data: sells
            .filter((s) => s.returnPct !== null)
            .map((s) => ({
              value: [Math.max(1, s.days), Math.min(Y_MAX, Math.max(Y_MIN, s.returnPct!))],
              symbolSize: 5 + 20 * Math.sqrt(Math.abs(s.cost) / maxCost),
              itemStyle: { color: colorOf(m.colors, theme, s.symbol), opacity: 0.75 },
            })),
          markLine: {
            silent: true,
            symbol: 'none',
            lineStyle: { color: theme.muted },
            data: [{ yAxis: 0 }],
            label: { show: false },
          },
        },
      ],
    }),
    [sells, theme, locale, sym, t, maxCost, m.colors],
  );
  return (
    <ChartCard
      id="sell-scatter"
      title={t('dash.pnl.scatter.title')}
      info={t('dash.pnl.scatter.info')}
      empty={sells.length === 0 ? t('dash.empty.noSells') : null}
      className="col-span-full"
      table={() => ({
        columns: [
          t('dash.col.date'),
          t('dash.col.symbol'),
          t('dash.pnl.daysAxis'),
          t('dash.pnl.cost'),
          t('dash.pnl.realized'),
          t('dash.pnl.return'),
        ],
        rows: sells.map((s) => [
          s.date,
          s.symbol,
          s.days,
          money(s.cost, locale),
          money(s.gain, locale),
          pct(s.returnPct, locale),
        ]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={chartHeight(phone, 340)}
          label={t('dash.pnl.scatter.title')}
          theme={theme}
          testId="chart-sell-scatter"
        />
      )}
    </ChartCard>
  );
}

/** Realized gain by how long the lots were held before the sale, with count and win rate. */
export function HoldPeriodWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  const b = m.pnl.holdBuckets;
  const sym = currencySymbol(m.currency);
  const option = useMemo(
    () => ({
      tooltip: {
        ...tooltipStyle(theme),
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (ps: { dataIndex: number }[]) => {
          const x = b[ps[0]!.dataIndex]!;
          return `${t(`dash.pnl.buckets.${x.key}`)}<br/>${sym}${money(x.gain, locale)}<br/>${t('dash.pnl.winRate', { n: x.count, rate: pct(x.count ? x.wins / x.count : null, locale, 0) })}`;
        },
      },
      grid: { left: 8, right: 8, top: 24, bottom: 8, containLabel: true },
      xAxis: { type: 'category', data: b.map((x) => t(`dash.pnl.buckets.${x.key}`)), ...axisStyle(theme) },
      yAxis: {
        type: 'value',
        ...axisStyle(theme),
        axisLabel: { ...axisStyle(theme).axisLabel, formatter: (v: number) => compact(v, locale) },
      },
      series: [
        {
          type: 'bar',
          data: b.map((x) => ({ value: x.gain, itemStyle: { color: signColor(theme, x.gain) } })),
          label: {
            show: true,
            position: 'top',
            color: theme.muted,
            fontSize: 11,
            formatter: (p: { dataIndex: number }) => {
              const x = b[p.dataIndex]!;
              return x.count ? `${x.count} · ${pct(x.wins / x.count, locale, 0)}` : '';
            },
          },
        },
      ],
    }),
    [b, theme, locale, sym, t],
  );
  return (
    <ChartCard
      id="hold-period"
      title={t('dash.pnl.hold.title')}
      info={t('dash.pnl.hold.info')}
      empty={m.pnl.sells.length === 0 ? t('dash.empty.noSells') : null}
      className="col-span-full lg:col-span-4"
      table={() => ({
        columns: [t('dash.pnl.period'), t('dash.pnl.sells'), t('dash.pnl.wins'), t('dash.pnl.realized')],
        rows: b.map((x) => [t(`dash.pnl.buckets.${x.key}`), x.count, x.wins, money(x.gain, locale)]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={chartHeight(phone, 220)}
          label={t('dash.pnl.hold.title')}
          theme={theme}
          testId="chart-hold-period"
        />
      )}
    </ChartCard>
  );
}

/** Buys and sales per month (counts). */
export function ActivityWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  const a = m.pnl.activity;
  const option = useMemo(
    () => ({
      tooltip: { ...tooltipStyle(theme), trigger: 'axis', axisPointer: { type: 'shadow' } },
      legend: { top: 0, textStyle: { color: theme.fg } },
      grid: { left: 8, right: 8, top: 28, bottom: 8, containLabel: true },
      xAxis: { type: 'category', data: a.months.map((x) => monthLabel(x, locale)), ...axisStyle(theme) },
      yAxis: { type: 'value', minInterval: 1, ...axisStyle(theme) },
      series: [
        { name: t('dash.pnl.buys'), type: 'bar', stack: 'n', data: a.buys, itemStyle: { color: theme.primary } },
        { name: t('dash.pnl.sells'), type: 'bar', stack: 'n', data: a.sells, itemStyle: { color: theme.accent } },
      ],
    }),
    [a, theme, locale, t],
  );
  return (
    <ChartCard
      id="activity"
      title={t('dash.pnl.activity.title')}
      info={t('dash.pnl.activity.info')}
      empty={m.tradeCount === 0 ? t('dash.empty.noTrades') : null}
      className="col-span-full lg:col-span-6"
      table={() => ({
        columns: [t('dash.col.month'), t('dash.pnl.buys'), t('dash.pnl.sells')],
        rows: a.months.map((x, i) => [monthLabel(x, locale), a.buys[i]!, a.sells[i]!]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={chartHeight(phone, 260)}
          label={t('dash.pnl.activity.title')}
          theme={theme}
          testId="chart-activity"
        />
      )}
    </ChartCard>
  );
}
