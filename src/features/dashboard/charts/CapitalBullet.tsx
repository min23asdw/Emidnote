import { useMemo, useState, type ReactNode } from 'react';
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

/** Rows drawn before "show all": the largest buys. Fewer on a phone, where each row is a screen's width. */
export const CAPITAL_VISIBLE = 12;
export const CAPITAL_VISIBLE_PHONE = 6;

/** Bar and row sizes; a phone gets thinner bars and rows so more fit on one screen. */
function sizes(phone: boolean) {
  const track = phone ? 22 : 29;
  return { track, back: track - 4, row: phone ? 40 : 48, labelRoom: phone ? 76 : 96, font: phone ? 12 : 13 };
}
/** Height of the value axis under the rows. */
const AXIS_HEIGHT = 28;

/** Chart height for `n` ticker rows plus the value axis, never under the usual height. */
function rowsHeight(phone: boolean, n: number): number {
  return Math.max(chartHeight(phone, 320), n * sizes(phone).row + 24 + AXIS_HEIGHT);
}

/** The longer of money in and money back, per row: the value scale follows it. */
const rowReach = (x: CapitalRow) => Math.max(x.bought, x.proceeds + x.valueNow);

/** The rows to draw: the `limit` largest buys unless all are asked for. Rows come largest buy first. */
export function capitalShown<T>(rows: readonly T[], limit: number, all: boolean): readonly T[] {
  return all ? rows : rows.slice(0, limit);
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
  phone = false,
) {
  const size = sizes(phone);
  const sold = theme.palette[1] ?? theme.accent;
  const symbols = rows.map((x) => x.symbol);
  const rich = signedRich(theme);
  const gainLabel = (i: number) => {
    const x = rows[i];
    if (!x) return '';
    const { gain, ratio } = capitalGain(x);
    return `{${gain >= 0 ? 'up' : 'down'}|${signedMoney(gain, locale, sym)}}\n{sub|${pct(ratio, locale)}}`;
  };
  const overlay = { type: 'bar', yAxisIndex: 1, barWidth: size.track, barGap: '-100%', silent: true };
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
    grid: { left: 8, right: size.labelRoom, top: 8, bottom: 8, containLabel: true },
    xAxis: {
      type: 'value',
      ...axisStyle(theme),
      axisLabel: { ...axisLabelFmt(theme, (v: number) => compact(v, locale)), hideOverlap: true },
    },
    yAxis: [symbolAxis(theme, symbols), { type: 'category', data: symbols, show: false }],
    series: [
      {
        name: t('exp.capital.bought'),
        type: 'bar',
        yAxisIndex: 1,
        barWidth: size.track,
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
            up: { ...rich.up, fontSize: size.font, lineHeight: size.font + 5 },
            down: { ...rich.down, fontSize: size.font, lineHeight: size.font + 5 },
          },
        },
        tooltip: { show: false },
        z: 0,
      },
      {
        name: t('exp.capital.proceeds'),
        type: 'bar',
        stack: 'back',
        barWidth: size.back,
        data: rows.map((x) => x.proceeds),
        itemStyle: { color: sold, borderRadius: [4, 0, 0, 4] },
        z: 2,
      },
      {
        name: t('exp.capital.now'),
        type: 'bar',
        stack: 'back',
        barWidth: size.back,
        data: rows.map((x) => x.valueNow),
        itemStyle: { color: theme.primary, borderRadius: [0, 4, 4, 0] },
        z: 2,
      },
    ],
  };
}

/**
 * The colour key, at the right of the card's header next to the table toggle. Plain HTML rather than an ECharts
 * legend, so it wraps on a phone instead of taking rows from the chart; looks like legendStyle's.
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
  const [showAll, setShowAll] = useState(false);
  const held = useMemo(() => all.filter((x) => x.valueNow > 0), [all]);
  const limit = phone ? CAPITAL_VISIBLE_PHONE : CAPITAL_VISIBLE;
  const hidden = Math.max(0, held.length - limit);
  // Largest at the top: a category y-axis draws its first entry at the bottom.
  const rows = useMemo(() => [...capitalShown(held, limit, showAll)].reverse(), [held, limit, showAll]);
  const option = useMemo(() => capitalOption(rows, theme, locale, t, sym, phone), [rows, theme, locale, t, sym, phone]);
  return (
    <ChartCard
      id={id}
      title={title}
      info={info}
      extra={extra}
      aside={<CapitalLegend theme={theme} t={t} />}
      empty={held.length === 0 ? t('dash.empty.noHoldings') : null}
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
        // No scroll box inside the card: a page scroll must never get caught in the chart. The largest buys are drawn
        // and the rest wait behind "show all", which grows the chart instead.
        <div className="flex flex-col">
          <EChart
            ref={ref}
            option={option}
            height={rowsHeight(phone, rows.length)}
            label={title}
            theme={theme}
            testId={testId}
          />
          {hidden > 0 || showAll ? (
            <button
              type="button"
              className="mt-1 self-center rounded-full px-3 py-1.5 text-xs font-medium text-primary hover:bg-muted"
              aria-expanded={showAll}
              onClick={() => setShowAll((v) => !v)}
              data-testid={`${testId}-more`}
            >
              {showAll ? t('exp.capital.showLess') : t('exp.capital.showAll', { count: held.length })}
            </button>
          ) : null}
        </div>
      )}
    </ChartCard>
  );
}
