import { useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChartCard } from '../ChartCard';
import { EChart } from './EChart';
import { axisLabelFmt, axisStyle, chartHeight, compact, money, pct, shadowTooltip, type Locale } from '../fmt';
import type { ChartTheme } from './theme';
import { legendStyle, signedMoney, signedRich, symbolAxis } from './chartStyle';
import type { CapitalRow } from '@/domain/perfAnalytics';

/**
 * Money put into each ticker against what came back (sales + value still held), as a bullet chart. Shared by the
 * Overview (statement / own-trade prices) and the Experimental page (fetched market prices).
 */

export type { CapitalRow };

/** Tickers drawn, largest buys first. */
export const CAPITAL_TOP = 12;
/** Bar thickness of the money-in track and of the money-back bar drawn inside it. */
const TRACK_WIDTH = 29;
const BACK_WIDTH = TRACK_WIDTH - 4;
/** Height per ticker row: the bar plus a two-line gain label. */
const ROW_HEIGHT = 48;

/** Gain and gain as a share of what was bought (null when nothing was bought). */
export function capitalGain(x: CapitalRow): { gain: number; ratio: number | null } {
  const gain = x.proceeds + x.valueNow - x.bought;
  return { gain, ratio: x.bought > 0 ? gain / x.bought : null };
}

/**
 * Money put in is a wide light track with a dashed outline, money back (sales + value now) a stacked bar filling it,
 * so a bar running past the outline is a gain and one stopping short is a loss. Each row ends with the gain.
 * The track sits on a second, hidden category axis, so ECharts centres it on the same row instead of beside the bar.
 */
export function capitalOption(
  rows: readonly CapitalRow[],
  theme: ChartTheme,
  locale: Locale,
  t: (key: string) => string,
  sym: string,
) {
  const sold = theme.palette[1] ?? theme.accent;
  const symbols = rows.map((x) => x.symbol);
  const rich = signedRich(theme);
  const gainLabel = (i: number) => {
    const x = rows[i];
    if (!x) return '';
    const { gain, ratio } = capitalGain(x);
    return `{${gain >= 0 ? 'up' : 'down'}|${signedMoney(gain, locale, sym)}}\n{sub|${pct(ratio, locale)}}`;
  };
  const overlay = { type: 'bar', yAxisIndex: 1, barWidth: TRACK_WIDTH, barGap: '-100%', silent: true };
  return {
    tooltip: {
      ...shadowTooltip(theme),
      formatter: (ps: { dataIndex: number }[]) => {
        const x = rows[ps[0]?.dataIndex ?? 0];
        if (!x) return '';
        const { gain, ratio } = capitalGain(x);
        const color = gain >= 0 ? theme.positive : theme.negative;
        return [
          `<b>${x.symbol}</b>`,
          `${t('exp.capital.bought')} ${sym}${money(x.bought, locale, 0)}`,
          `${t('exp.capital.proceeds')} ${sym}${money(x.proceeds, locale, 0)}`,
          `${t('exp.capital.now')} ${sym}${money(x.valueNow, locale, 0)}`,
          `<span style="color:${color};font-weight:600">${t('exp.capital.gain')} ${sym}${money(gain, locale, 0)} (${pct(ratio, locale)})</span>`,
        ].join('<br/>');
      },
    },
    legend: legendStyle(theme, {
      data: [
        // The swatch shows the dashed outline the track draws on top.
        {
          name: t('exp.capital.bought'),
          itemStyle: { borderColor: theme.fg, borderWidth: 1, borderType: 'dashed' },
        },
        t('exp.capital.proceeds'),
        t('exp.capital.now'),
      ],
    }),
    grid: { left: 8, right: 96, top: 32, bottom: 8, containLabel: true },
    xAxis: {
      type: 'value',
      ...axisStyle(theme),
      axisLabel: axisLabelFmt(theme, (v: number) => compact(v, locale)),
    },
    yAxis: [symbolAxis(theme, symbols), { type: 'category', data: symbols, show: false }],
    series: [
      {
        name: t('exp.capital.bought'),
        type: 'bar',
        yAxisIndex: 1,
        barWidth: TRACK_WIDTH,
        data: rows.map((x) => x.bought),
        itemStyle: { color: theme.dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)', borderRadius: 4 },
        emphasis: { disabled: true },
        z: 1,
      },
      {
        // The track's dashed outline, drawn above the money-back bar so the amount put in stays visible over it.
        ...overlay,
        name: 'bought-outline',
        data: rows.map((x) => x.bought),
        itemStyle: {
          color: 'transparent',
          borderColor: theme.fg,
          borderWidth: 1.5,
          borderType: 'dashed',
          borderRadius: 4,
          opacity: 0.7,
        },
        tooltip: { show: false },
        z: 3,
      },
      {
        // Invisible bar as long as the longer of the two, only to place the gain label past both ends.
        ...overlay,
        name: 'gain-label',
        data: rows.map((x) => Math.max(x.bought, x.proceeds + x.valueNow)),
        itemStyle: { color: 'transparent' },
        label: {
          show: true,
          position: 'right',
          distance: 8,
          formatter: (p: { dataIndex: number }) => gainLabel(p.dataIndex),
          rich: {
            ...rich,
            up: { ...rich.up, fontSize: 13, lineHeight: 18 },
            down: { ...rich.down, fontSize: 13, lineHeight: 18 },
          },
        },
        tooltip: { show: false },
        z: 0,
      },
      {
        name: t('exp.capital.proceeds'),
        type: 'bar',
        stack: 'back',
        barWidth: BACK_WIDTH,
        data: rows.map((x) => x.proceeds),
        itemStyle: { color: sold, borderRadius: [4, 0, 0, 4] },
        z: 2,
      },
      {
        name: t('exp.capital.now'),
        type: 'bar',
        stack: 'back',
        barWidth: BACK_WIDTH,
        data: rows.map((x) => x.valueNow),
        itemStyle: { color: theme.primary, borderRadius: [0, 4, 4, 0] },
        z: 2,
      },
    ],
  };
}

interface CapitalBulletCardProps {
  /** Every ticker, largest buys first; the chart draws the first CAPITAL_TOP, the table lists all. */
  all: readonly CapitalRow[];
  id: string;
  title: string;
  info: string;
  testId: string;
  theme: ChartTheme;
  locale: Locale;
  phone: boolean;
  /** Currency sign of the figures. */
  sym?: string;
  /** Shown next to the title, e.g. where the prices came from. */
  extra?: ReactNode;
}

/** The bullet chart in a card, with the full table behind "view as table". */
export function CapitalBulletCard({
  all,
  id,
  title,
  info,
  testId,
  theme,
  locale,
  phone,
  sym = '฿',
  extra,
}: CapitalBulletCardProps) {
  const { t } = useTranslation();
  // Largest at the top: a category y-axis draws its first entry at the bottom.
  const rows = useMemo(() => all.slice(0, CAPITAL_TOP).reverse(), [all]);
  const option = useMemo(() => capitalOption(rows, theme, locale, t, sym), [rows, theme, locale, t, sym]);
  return (
    <ChartCard
      id={id}
      title={title}
      info={info}
      extra={extra}
      empty={rows.length === 0 ? t('dash.empty.noHoldings') : null}
      table={() => ({
        columns: [
          t('dash.col.symbol'),
          t('exp.capital.bought'),
          t('exp.capital.proceeds'),
          t('exp.capital.now'),
          t('exp.capital.gain'),
        ],
        rows: all.map((x) => [
          x.symbol,
          money(x.bought, locale),
          money(x.proceeds, locale),
          money(x.valueNow, locale),
          money(capitalGain(x).gain, locale),
        ]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={Math.max(chartHeight(phone, 320), rows.length * ROW_HEIGHT + 48)}
          label={title}
          theme={theme}
          testId={testId}
        />
      )}
    </ChartCard>
  );
}
