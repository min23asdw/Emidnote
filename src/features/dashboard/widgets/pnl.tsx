import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { PriceBadge } from '../PriceSource';
import { ChartCard } from '../ChartCard';
import { EChart } from '../charts/EChart';
import { CAPITAL_TOP, CapitalBulletCard } from '../charts/CapitalBullet';
import {
  axisLabelFmt,
  axisStyle,
  chartHeight,
  compact,
  currencySymbol,
  money,
  monthLabel,
  pct,
  shadowTooltip,
  tooltipStyle,
} from '../fmt';
import { sectorColor } from '@/features/colors/tickerColors';
import type { AssetType } from '../assetType';
import { colorOf, topAndBottom, useSectorName, type WidgetProps } from './types';

/**
 * Profit and trading-behaviour charts computed offline from the cost lots (model `pnl`). Unrealized figures are
 * valued with the latest monthly statement price or the last own trade price; a badge always says which.
 */

const TOP = 12;
/** The scatter's y axis is cut here; points beyond sit on the edge (a 10× winner would flatten everything else). */
const Y_MIN = -1;
const Y_MAX = 3;

const signColor = (theme: WidgetProps['theme'], v: number) => (v >= 0 ? theme.positive : theme.negative);

/** Who made money and who lost it: realized + unrealized per ticker, the best and the worst 12. */
export function TickerPnlWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  const sym = currencySymbol(m.currency);
  const all = m.pnl.tickers;
  const rows = useMemo(() => topAndBottom(all, TOP), [all]);
  const option = useMemo(
    () => ({
      tooltip: {
        ...shadowTooltip(theme),
        valueFormatter: (v: number) => `${sym}${money(v, locale)}`,
      },
      legend: { top: 0, textStyle: { color: theme.fg } },
      grid: { left: 8, right: 16, top: 28, bottom: 8, containLabel: true },
      xAxis: {
        type: 'value',
        ...axisStyle(theme),
        axisLabel: axisLabelFmt(theme, (v: number) => compact(v, locale)),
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
      extra={<PriceBadge prices={m.pnl.prices} locale={locale} />}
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

/** Per ticker: money put in against sales plus value held now, at offline prices (or fetched ones where newer). */
export function CapitalBackWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  return (
    <CapitalBulletCard
      all={m.pnl.capital}
      id="capital-back"
      title={t('dash.pnl.capitalBack.title')}
      info={t('dash.pnl.capitalBack.info', { n: CAPITAL_TOP })}
      testId="chart-capital-back"
      theme={theme}
      locale={locale}
      phone={phone}
      sym={currencySymbol(m.currency)}
      extra={<PriceBadge prices={m.pnl.prices} locale={locale} />}
    />
  );
}

/** Horizontal bars of a return per label, coloured by sign (the chart body shared by the theme and held returns). */
function returnBars(theme: WidgetProps['theme'], locale: WidgetProps['locale'], labels: string[], returns: number[]) {
  return {
    grid: { left: 8, right: 16, top: 8, bottom: 8, containLabel: true },
    xAxis: {
      type: 'value',
      ...axisStyle(theme),
      axisLabel: axisLabelFmt(theme, (v: number) => pct(v, locale, 0)),
    },
    yAxis: { type: 'category', data: labels, ...axisStyle(theme) },
    series: [{ type: 'bar', data: returns.map((value) => ({ value, itemStyle: { color: signColor(theme, value) } })) }],
  };
}

/** Return per theme (sector): total P&L ÷ money bought in it. */
export function ThemeReturnWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  const name = useSectorName();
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
      ...returnBars(
        theme,
        locale,
        rows.map((r) => name(r.name)),
        rows.map((r) => r.returnPct!),
      ),
    }),
    [rows, theme, locale, name, m.currency],
  );
  return (
    <ChartCard
      id="theme-return"
      title={t('dash.pnl.themeReturn.title')}
      info={t('dash.pnl.themeReturn.info')}
      extra={<PriceBadge prices={m.pnl.prices} locale={locale} />}
      empty={rows.length === 0 ? t('dash.empty.noBuys') : null}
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

/** Fixed slot in the colour-blind-safe palette per asset type, so a type keeps its colour across filters. */
const TYPE_SLOT: Record<AssetType, number> = { STOCK: 0, FUND: 2, TH_STOCK: 1, OPTION: 3 };

/** Asset allocation: what is held now, by value, per asset type and per sector (two donuts). */
export function ThemeWeightWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  const name = useSectorName();
  const rows = useMemo(() => m.pnl.themes.filter((x) => x.value > 0), [m.pnl.themes]);
  const types = m.pnl.assetTypes;
  const total = rows.reduce((s, r) => s + r.value, 0);
  const typeName = useCallback((k: AssetType) => t(`dash.pnl.themeWeight.type.${k}`), [t]);
  const option = useMemo(() => {
    // Side by side in a half-width card; one above the other on a phone, where side by side left no room for labels.
    const at = (i: 0 | 1): [string, string] => (phone ? ['50%', i ? '76%' : '28%'] : [i ? '75%' : '25%', '55%']);
    const pie = (data: { name: string; value: number; itemStyle: { color: string } }[], center: [string, string]) => ({
      type: 'pie',
      radius: phone ? ['22%', '34%'] : ['36%', '56%'],
      center,
      itemStyle: { borderColor: theme.card, borderWidth: 2 },
      // Name over percent: on one line ECharts cut the sector names short on a phone ("เทคโ…").
      label: { color: theme.fg, fontSize: 11, formatter: '{b}\n{d}%', width: 80, overflow: 'truncate' },
      labelLine: { length: 6, length2: 6 },
      // Same as the breakdown pies: no label on slivers, and labels never drawn over each other.
      minShowLabelAngle: 14,
      avoidLabelOverlap: true,
      labelLayout: { hideOverlap: true, moveOverlap: 'shiftY' },
      data,
    });
    const heading = (text: string, i: 0 | 1) => ({
      text,
      left: at(i)[0],
      top: phone ? (i ? '50%' : '2%') : 0,
      textAlign: 'center',
      textStyle: { color: theme.muted, fontSize: 12, fontWeight: 500 },
    });
    return {
      tooltip: {
        ...tooltipStyle(theme),
        formatter: (p: { name: string; value: number; percent: number }) =>
          `${p.name}<br/>${currencySymbol(m.currency)}${money(p.value, locale)} · ${pct(p.percent / 100, locale)}`,
      },
      title: [heading(t('dash.pnl.themeWeight.byType'), 0), heading(t('dash.pnl.themeWeight.bySector'), 1)],
      series: [
        pie(
          types.map((r) => ({
            name: typeName(r.name),
            value: r.value,
            itemStyle: { color: theme.palette[TYPE_SLOT[r.name]]! },
          })),
          at(0),
        ),
        pie(
          rows.map((r) => ({ name: name(r.name), value: r.value, itemStyle: { color: sectorColor(r.name) } })),
          at(1),
        ),
      ],
    };
  }, [rows, types, theme, locale, phone, name, typeName, t, m.currency]);
  const share = (v: number) => pct(total > 0 ? v / total : null, locale);
  return (
    <ChartCard
      id="theme-weight"
      title={t('dash.pnl.themeWeight.title')}
      info={t('dash.pnl.themeWeight.info')}
      empty={rows.length === 0 ? t('dash.empty.noHoldings') : null}
      extra={<PriceBadge prices={m.pnl.prices} locale={locale} />}
      table={() => ({
        columns: [t('dash.pnl.themeWeight.group'), t('dash.col.name'), t('dash.pnl.value'), t('dash.col.weight')],
        rows: [
          ...types.map((r) => [
            t('dash.pnl.themeWeight.byType'),
            typeName(r.name),
            money(r.value, locale),
            share(r.value),
          ]),
          ...rows.map((r) => [
            t('dash.pnl.themeWeight.bySector'),
            name(r.name),
            money(r.value, locale),
            share(r.value),
          ]),
        ],
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={phone ? 480 : 300}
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
      ...returnBars(
        theme,
        locale,
        rows.map((r) => r.symbol),
        rows.map((r) => r.returnPct!),
      ),
    }),
    [rows, theme, locale, m.currency],
  );
  return (
    <ChartCard
      id="held-return"
      title={t('dash.pnl.held.title')}
      info={t('dash.pnl.held.info')}
      empty={rows.length === 0 ? t('dash.empty.noHoldings') : null}
      extra={<PriceBadge prices={m.pnl.prices} locale={locale} />}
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
        ...shadowTooltip(theme),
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
        axisLabel: axisLabelFmt(theme, (v: number) => compact(v, locale)),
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
        axisLabel: axisLabelFmt(theme, (v: number) => pct(v, locale, 0)),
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
        ...shadowTooltip(theme),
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
        axisLabel: axisLabelFmt(theme, (v: number) => compact(v, locale)),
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
      tooltip: shadowTooltip(theme),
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
