import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChartCard } from '@/features/dashboard/ChartCard';
import { EChart } from '@/features/dashboard/charts/EChart';
import {
  axisLabelFmt,
  axisStyle,
  chartHeight,
  compact,
  money,
  tooltipStyle,
  type Locale,
} from '@/features/dashboard/fmt';
import type { ChartTheme } from '@/features/dashboard/charts/theme';
import { colorOf } from '@/features/dashboard/widgets/types';
import { timeAxis, type ChartProps } from './PerfCharts';
import { useSplitMarkLine } from './useSplitMarkLine';
import { GainPicker, type GainChip } from './GainPicker';

/**
 * Each held ticker's gain week by week. Every ticker is a faint grey line for context; a few picked ones are drawn in
 * colour with their name at the line's end, so the chart stays readable with many tickers held.
 */

/** Desktop height before the 1.5× stretch: every held ticker is a line, so the chart gets taller to stay readable. */
const GAIN_HEIGHT = 340;
/** Tickers picked at first: this many largest gains and this many largest losses (fewer on a phone). */
const DEFAULT_EACH_SIDE = 3;
const DEFAULT_EACH_SIDE_PHONE = 2;
/** With nothing picked, the tooltip lists this many tickers with the largest gain or loss that week. */
const TOOLTIP_FALLBACK = 5;
/** Room on the right for the name and figure at the end of each picked line. */
const END_LABEL_ROOM = 110;
const END_LABEL_ROOM_PHONE = 84;

/** Holds the zero and split lines on its own, so dimming or highlighting a ticker never dims them. */
const MARKS = '__marks__';

export interface GainLine {
  symbol: string;
  /** null before the ticker's first trade, so a line starts where the ticker does. */
  values: (number | null)[];
  /** Gain at the last week. */
  last: number;
}

/** Every ticker still held, largest gain or loss now first, each from its first trade on. */
export function gainLines(
  gainBySymbol: Readonly<Record<string, readonly number[]>>,
  heldNow: readonly string[],
): GainLine[] {
  const held = new Set(heldNow);
  return Object.entries(gainBySymbol)
    .filter(([symbol]) => held.has(symbol))
    .map(([symbol, g]) => {
      const first = g.findIndex((v) => Math.abs(v) > 1e-6);
      const start = first < 0 ? g.length : Math.max(0, first - 1);
      return { symbol, values: g.map((v, i) => (i < start ? null : v)), last: g.at(-1) ?? 0 };
    })
    .filter((x) => x.values.some((v) => v !== null))
    .sort((a, b) => Math.abs(b.last) - Math.abs(a.last) || a.symbol.localeCompare(b.symbol));
}

/** The tickers picked at first: the `each` largest gains, then the `each` largest losses. */
export function defaultPicks(lines: readonly GainLine[], each = DEFAULT_EACH_SIDE): string[] {
  const byGain = [...lines].sort((a, b) => b.last - a.last);
  const gains = byGain.filter((l) => l.last > 0).slice(0, each);
  const losses = byGain
    .filter((l) => l.last < 0)
    .reverse()
    .slice(0, each);
  return [...gains, ...losses].map((l) => l.symbol);
}

/** The zero line, then any split lines of the picked tickers. */
function zeroAndSplits(theme: ChartTheme, splitLine: ReturnType<typeof useSplitMarkLine>) {
  const zero = {
    yAxis: 0,
    lineStyle: { color: theme.muted, type: 'solid', width: 1 },
    label: { show: false },
    tooltip: { show: false },
  };
  return { silent: !splitLine, symbol: 'none', ...splitLine, data: [zero, ...(splitLine?.data ?? [])] };
}

interface GainOptionInput {
  lines: readonly GainLine[];
  picked: ReadonlySet<string>;
  weeks: readonly string[];
  theme: ChartTheme;
  locale: Locale;
  colors: Record<string, string>;
  splitLine: ReturnType<typeof useSplitMarkLine>;
  /** A phone draws only the picked lines (no grey context) with fewer date labels. */
  phone?: boolean;
}

type TooltipParam = { seriesName: string; marker: string; value: [string, number | null] };

/** Axis tooltip: the picked tickers that week, largest first; with none picked, the largest gains and losses. */
function gainTooltip(
  { picked, weeks, locale }: Pick<GainOptionInput, 'picked' | 'weeks' | 'locale'>,
  ps: (TooltipParam & { dataIndex: number })[],
) {
  const week = weeks[ps[0]?.dataIndex ?? 0];
  const valued = ps.filter((p) => p.value[1] !== null && p.seriesName !== MARKS);
  const shown =
    picked.size > 0
      ? valued.filter((p) => picked.has(p.seriesName))
      : [...valued].sort((a, b) => Math.abs(b.value[1]!) - Math.abs(a.value[1]!)).slice(0, TOOLTIP_FALLBACK);
  const rows = shown
    .sort((a, b) => b.value[1]! - a.value[1]!)
    .map((p) => `${p.marker}${p.seriesName}: ฿${money(p.value[1]!, locale, 0)}`);
  return [`<b>${week}</b>`, ...rows].join('<br/>');
}

/** Grey context lines first, picked ones on top in colour with an end label. */
export function gainOption(input: GainOptionInput) {
  const { lines, picked, weeks, theme, locale, colors, splitLine, phone = false } = input;
  // On a phone the grey context lines only blur the picked ones on a narrow chart: the chips still list every ticker.
  const context = phone ? [] : lines.filter((l) => !picked.has(l.symbol));
  const ordered = [...context, ...lines.filter((l) => picked.has(l.symbol))];
  return {
    tooltip: {
      ...tooltipStyle(theme),
      trigger: 'axis',
      formatter: (ps: (TooltipParam & { dataIndex: number })[]) => gainTooltip(input, ps),
    },
    grid: { left: 8, right: phone ? END_LABEL_ROOM_PHONE : END_LABEL_ROOM, top: 16, bottom: 8, containLabel: true },
    xAxis: timeAxis(theme, phone),
    yAxis: {
      type: 'value',
      ...axisStyle(theme),
      axisLabel: axisLabelFmt(theme, (v: number) => compact(v, locale)),
    },
    series: [
      { name: MARKS, type: 'line', data: [], silent: true, markLine: zeroAndSplits(theme, splitLine) },
      ...ordered.map((l) => {
        const color = colorOf(colors, theme, l.symbol);
        const on = picked.has(l.symbol);
        return {
          name: l.symbol,
          type: 'line',
          symbol: 'none',
          connectNulls: false,
          triggerLineEvent: true,
          data: weeks.map((w, i) => [w, l.values[i]]),
          z: on ? 3 : 1,
          lineStyle: on ? { color, width: 2.5 } : { color: theme.muted, width: 1, opacity: 0.35 },
          itemStyle: { color: on ? color : theme.muted },
          // Hovering any line lifts it in its own colour; clicking it picks or unpicks it.
          emphasis: { focus: 'series', lineStyle: { color, width: on ? 3 : 2, opacity: 1 } },
          endLabel: on
            ? {
                show: true,
                color,
                fontWeight: 600,
                ...(phone ? { fontSize: 11 } : {}),
                formatter: (p: { seriesName: string; value: [string, number | null] }) =>
                  `${p.seriesName} ${compact(p.value[1] ?? 0, locale)}`,
              }
            : { show: false },
          labelLayout: { moveOverlap: 'shiftY' },
        };
      }),
    ],
  };
}

/** Picked tickers: the default pick until the user changes it, kept to tickers still drawn. */
function usePicked(lines: readonly GainLine[], phone: boolean) {
  const [chosen, setChosen] = useState<readonly string[] | null>(null);
  const picked = useMemo(() => {
    const drawn = new Set(lines.map((l) => l.symbol));
    return new Set(
      (chosen ?? defaultPicks(lines, phone ? DEFAULT_EACH_SIDE_PHONE : DEFAULT_EACH_SIDE)).filter((s) => drawn.has(s)),
    );
  }, [chosen, lines, phone]);
  const toggle = useCallback(
    (symbol: string) => setChosen(picked.has(symbol) ? [...picked].filter((s) => s !== symbol) : [...picked, symbol]),
    [picked],
  );
  const reset = useCallback(() => setChosen(null), []);
  const clear = useCallback(() => setChosen([]), []);
  return { picked, toggle, reset, clear };
}

/** Each ticker's gain in THB week by week: value then + money taken out − money put in. */
export function GainByTickerChart({ r, theme, locale, phone, colors }: ChartProps) {
  const { t } = useTranslation();
  const lines = useMemo(() => gainLines(r.gainBySymbol, r.heldNow), [r.gainBySymbol, r.heldNow]);
  const { picked, toggle, reset, clear } = usePicked(lines, phone);
  const pickedList = useMemo(() => [...picked], [picked]);
  // Split lines only for the picked tickers: one per split of every ticker held would bury the chart.
  const splitLine = useSplitMarkLine(pickedList, r.weeks, theme);
  const option = useMemo(
    () => gainOption({ lines, picked, weeks: r.weeks, theme, locale, colors, splitLine, phone }),
    [lines, picked, r.weeks, theme, locale, colors, splitLine, phone],
  );
  const chips: GainChip[] = useMemo(
    () =>
      [...lines]
        .sort((a, b) => b.last - a.last)
        .map((l) => ({ symbol: l.symbol, last: l.last, color: colorOf(colors, theme, l.symbol) })),
    [lines, colors, theme],
  );
  const onClick = useCallback(
    (p: { seriesName?: string }) => {
      if (p.seriesName && p.seriesName !== MARKS) toggle(p.seriesName);
    },
    [toggle],
  );
  return (
    <ChartCard
      id="exp-gain"
      title={t('exp.gain.title')}
      info={t('exp.gain.info')}
      empty={lines.length === 0 ? t('dash.empty.noHoldings') : null}
      table={() => ({
        columns: [t('dash.col.date'), ...lines.map((l) => l.symbol)],
        rows: r.weeks.map((w, i) => [w, ...lines.map((l) => (l.values[i] == null ? '' : money(l.values[i]!, locale)))]),
      })}
    >
      {(ref) => (
        <div className="flex flex-col">
          <GainPicker
            chips={chips}
            picked={picked}
            onToggle={toggle}
            onReset={reset}
            onClear={clear}
            theme={theme}
            locale={locale}
            phone={phone}
          />
          <EChart
            ref={ref}
            option={option}
            height={Math.round(chartHeight(phone, GAIN_HEIGHT) * 1.5)}
            label={t('exp.gain.title')}
            theme={theme}
            testId="chart-exp-gain"
            onClick={onClick}
          />
        </div>
      )}
    </ChartCard>
  );
}
