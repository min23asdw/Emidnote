import { useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChartCard } from '../ChartCard';
import { EChart } from './EChart';
import { axisLabelFmt, axisStyle, chartHeight, compact, money, pct, shadowTooltip, type Locale } from '../fmt';
import type { ChartTheme } from './theme';
import { signedMoney, signedRich, symbolAxis } from './chartStyle';
import type { CapitalRow } from '@/domain/perfAnalytics';

/**
 * Money put into each ticker against what came back (sales + value still held), as a bullet chart. Shared by the
 * Overview (statement / own-trade prices) and the Experimental page (fetched market prices).
 */

export type { CapitalRow };

/** Rows visible at once; past this many the chart scrolls inside its card. */
export const CAPITAL_VISIBLE = 12;
/** Bar thickness of the money-in track and of the money-back bar drawn inside it. */
const TRACK_WIDTH = 29;
const BACK_WIDTH = TRACK_WIDTH - 4;
/** Height per ticker row: the bar plus a two-line gain label. */
const ROW_HEIGHT = 48;
/** Height of the value axis drawn under the scrolling chart. */
const AXIS_HEIGHT = 28;

/** Chart height for `n` ticker rows and the hidden value-label row, never under the usual height less the axis. */
function rowsHeight(phone: boolean, n: number): number {
  return Math.max(chartHeight(phone, 320) - AXIS_HEIGHT, n * ROW_HEIGHT + 24);
}

/** The longer of money in and money back, per row: both charts take their value scale from it. */
const rowReach = (x: CapitalRow) => Math.max(x.bought, x.proceeds + x.valueNow);

/**
 * Grid and value axis shared by the chart and the axis drawn under it. The symbol labels and the value labels are laid
 * out the same way in both (hidden where not wanted), so `containLabel` gives both the same plot width and the axis
 * lines up with the bars.
 */
function sharedLayout(theme: ChartTheme, locale: Locale, showValues: boolean) {
  const label = axisLabelFmt(theme, (v: number) => compact(v, locale));
  return {
    grid: { left: 8, right: 96, containLabel: true },
    xAxis: {
      type: 'value',
      ...axisStyle(theme),
      axisLabel: showValues ? label : { ...label, color: 'transparent' },
    },
  };
}

/**
 * The value axis alone (0, 50K, 100K …), for under the chart's scroll box so it stays in view while the rows scroll.
 * An invisible bar per row as long as the chart's longest gives it the same scale.
 */
export function capitalAxisOption(rows: readonly CapitalRow[], theme: ChartTheme, locale: Locale) {
  const symbols = rows.map((x) => x.symbol);
  const { grid, xAxis } = sharedLayout(theme, locale, true);
  const yAxis = symbolAxis(theme, symbols);
  return {
    animation: false,
    grid: { ...grid, top: 0, bottom: 0 },
    xAxis: { ...xAxis, splitLine: { show: false } },
    yAxis: { ...yAxis, axisLabel: { ...yAxis.axisLabel, color: 'transparent' } },
    series: [
      {
        type: 'bar',
        silent: true,
        data: rows.map(rowReach),
        itemStyle: { color: 'transparent' },
        tooltip: { show: false },
      },
    ],
  };
}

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
  // Value labels hidden but laid out: the axis under the scroll box shows them (see sharedLayout).
  const { grid, xAxis } = sharedLayout(theme, locale, false);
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
    grid: { ...grid, top: 8, bottom: 0 },
    xAxis,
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
        data: rows.map(rowReach),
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

/**
 * The colour key, at the right of the card's header next to the table toggle, so it stays in view while the rows scroll. Plain HTML rather than an
 * ECharts legend, which lives inside the chart and would scroll away with it; looks like legendStyle's.
 */
function CapitalLegend({ theme, t }: { theme: ChartTheme; t: (key: string) => string }) {
  const swatch = { width: 12, height: 8, borderRadius: 2 };
  const items = [
    {
      name: t('exp.capital.bought'),
      style: { ...swatch, border: `1px dashed ${theme.fg}`, background: 'transparent' },
    },
    { name: t('exp.capital.proceeds'), style: { ...swatch, background: theme.palette[1] ?? theme.accent } },
    { name: t('exp.capital.now'), style: { ...swatch, background: theme.primary } },
  ];
  return (
    <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs" style={{ color: theme.fg }}>
      {items.map((x) => (
        <li key={x.name} className="flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block shrink-0" style={x.style} />
          {x.name}
        </li>
      ))}
    </ul>
  );
}

interface CapitalBulletCardProps {
  /** Every ticker, largest buys first; the chart draws those still held, the table lists all. */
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
  // Only what is still held; largest at the top: a category y-axis draws its first entry at the bottom.
  const rows = useMemo(() => all.filter((x) => x.valueNow > 0).reverse(), [all]);
  const option = useMemo(() => capitalOption(rows, theme, locale, t, sym), [rows, theme, locale, t, sym]);
  const axis = useMemo(() => capitalAxisOption(rows, theme, locale), [rows, theme, locale]);
  return (
    <ChartCard
      id={id}
      title={title}
      info={info}
      extra={extra}
      aside={<CapitalLegend theme={theme} t={t} />}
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
        // Past CAPITAL_VISIBLE rows the chart keeps its full height and scrolls inside this box (wheel or touch);
        // the colour key (in the header) and the value axis under the box stay in view.
        <div className="flex flex-col">
          <div
            className="overflow-y-auto"
            style={{ maxHeight: rowsHeight(phone, CAPITAL_VISIBLE) }}
            data-testid={`${testId}-scroll`}
          >
            <EChart
              ref={ref}
              option={option}
              height={rowsHeight(phone, rows.length)}
              label={title}
              theme={theme}
              testId={testId}
            />
          </div>
          <EChart option={axis} height={AXIS_HEIGHT} label={title} theme={theme} testId={`${testId}-axis`} />
        </div>
      )}
    </ChartCard>
  );
}
