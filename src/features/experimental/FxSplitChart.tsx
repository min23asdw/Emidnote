import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { cn } from '@/lib/cn';
import { ChartCard } from '@/features/dashboard/ChartCard';
import { EChart } from '@/features/dashboard/charts/EChart';
import { axisStyle, chartHeight, money, pct, shadowTooltip } from '@/features/dashboard/fmt';
import type { FxSplit, SplitPeriod } from '@/domain/perfExtras';
import type { ChartProps } from './PerfCharts';
import { pctAxis, type MoreProps } from './PerfMore';
import { legendStyle } from '@/features/dashboard/charts/chartStyle';

/** "+12.3%" / "-4.5%": a split reads by its sign. */
const signedPct = (v: number, locale: ChartProps['locale']) => `${v > 0 ? '+' : ''}${pct(v, locale)}`;
const rateText = (v: number | null) => (v === null ? '–' : v.toFixed(2));
const rateMove = (from: number | null, to: number | null) => (from && to ? to / from - 1 : null);

/** What the baht did between two USD/THB rates, in words: weaker helps a THB investor, stronger hurts. */
function bahtNote(t: TFunction, locale: ChartProps['locale'], from: number | null, to: number | null): string {
  const move = rateMove(from, to);
  if (move === null || Math.abs(move) < 0.0005) return t('exp.fxSplit.bahtFlat');
  return t(move > 0 ? 'exp.fxSplit.bahtWeaker' : 'exp.fxSplit.bahtStronger', { v: pct(Math.abs(move), locale) });
}

/** "2025" stays as is; "2025-Q2" reads "Q2 2025". */
const periodTitle = (key: string) => {
  const [y, q] = key.split('-');
  return q ? `${q} ${y}` : key;
};

/** Thin parts once the bars get many: past these counts the totals' values live in the tooltip and table only. */
const LABEL_MAX = { phone: 6, desktop: 12 };

interface SplitStatProps {
  label: string;
  value: string;
  swatch: string;
  /** A plain-words reading of the value, under it. */
  note?: string;
  className?: string;
}

/** One since-start figure above the chart: its colour key, label, value and, optionally, what it means. */
function SplitStat({ label, value, swatch, note, className }: SplitStatProps) {
  return (
    <div className={cn('min-w-0 rounded-lg bg-muted/50 px-2.5 py-2', className)}>
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <span className="size-2.5 shrink-0 rounded-sm" style={{ background: swatch }} aria-hidden />
        <span className="truncate">{label}</span>
      </p>
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-lg font-semibold tabular-nums">{value}</span>
        {note && <span className="text-xs text-muted-foreground tabular-nums">{note}</span>}
      </p>
    </div>
  );
}

const seg = 'min-h-8 rounded-lg px-2.5 text-xs whitespace-nowrap';
const segOn = 'bg-card font-medium shadow-sm';

/** Year or quarter, as a two-button segment in the card header. */
function PeriodToggle({ by, onChange }: { by: SplitPeriod; onChange: (by: SplitPeriod) => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex gap-1 rounded-xl bg-muted p-1" role="group" aria-label={t('exp.fxSplit.periodAria')}>
      {(['year', 'quarter'] as const).map((p) => (
        <button
          key={p}
          type="button"
          className={cn(seg, by === p && segOn)}
          aria-pressed={by === p}
          data-testid={`fxsplit-by-${p}`}
          onClick={() => onChange(p)}
        >
          {t(p === 'year' ? 'exp.fxSplit.byYear' : 'exp.fxSplit.byQuarter')}
        </button>
      ))}
    </div>
  );
}

interface OptionArgs extends Pick<ChartProps, 'theme' | 'locale' | 'phone'> {
  s: FxSplit;
  by: SplitPeriod;
  t: TFunction;
}

function fxSplitOption({ s, by, t, theme, locale, phone }: OptionArgs) {
  const quarter = by === 'quarter';
  const n = s.periods.length;
  const showTotals = n <= (phone ? LABEL_MAX.phone : LABEL_MAX.desktop);
  const dot = (color: string) =>
    `<span style="display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px;background:${color}"></span>`;
  const row = (color: string, label: string, v: number, bold = false) =>
    `<div style="display:flex;justify-content:space-between;gap:16px"><span>${dot(color)}${label}</span>` +
    `<span style="font-variant-numeric:tabular-nums${bold ? ';font-weight:600' : ''}">${signedPct(v, locale)}</span></div>`;
  // The year, and the USD/THB it started and ended at; a quarter shows its year only where a new one begins.
  const axisText = (key: string) => {
    const i = s.periods.indexOf(key);
    const [y, q] = key.split('-');
    if (q) return i === 0 || q === 'Q1' ? `{year|${q}}\n{rate|${y}}` : `{year|${q}}`;
    const from = s.rateFrom[i];
    const to = s.rateTo[i];
    return from && to ? `{year|${y}}\n{rate|฿${from.toFixed(1)}→${to.toFixed(1)}}` : `{year|${y}}`;
  };
  const barWidth = quarter ? 24 : 40;
  return {
    tooltip: {
      ...shadowTooltip(theme),
      formatter: (ps: { dataIndex: number }[]) => {
        const i = ps[0]?.dataIndex ?? 0;
        const from = s.rateFrom[i] ?? null;
        const to = s.rateTo[i] ?? null;
        return [
          `<div style="font-weight:600;margin-bottom:4px">${periodTitle(s.periods[i]!)}</div>`,
          row(theme.primary, t('exp.fxSplit.price'), s.price[i]!),
          row(theme.accent, t('exp.fxSplit.fx'), s.fx[i]!),
          `<div style="border-top:1px solid ${theme.border};margin:4px 0"></div>`,
          row(theme.fg, t('exp.fxSplit.total'), s.total[i]!, true),
          `<div style="margin-top:4px;color:${theme.muted}">USD/THB ${rateText(from)} → ${rateText(to)}</div>`,
          `<div style="color:${theme.muted}">${bahtNote(t, locale, from, to)}</div>`,
        ].join('');
      },
    },
    legend: legendStyle(theme, {
      data: [t('exp.fxSplit.price'), t('exp.fxSplit.fx'), t('exp.fxSplit.total')],
      itemGap: phone ? 8 : 16,
    }),
    grid: { left: 8, right: 8, top: 40, bottom: 8, containLabel: true },
    xAxis: {
      type: 'category',
      data: s.periods,
      ...axisStyle(theme),
      axisLabel: {
        ...axisStyle(theme).axisLabel,
        interval: quarter && n > 16 ? 'auto' : 0,
        lineHeight: 15,
        formatter: axisText,
        rich: {
          year: { color: theme.fg, fontSize: quarter ? 11 : 12, fontWeight: 600 },
          rate: { color: theme.muted, fontSize: 10 },
        },
      },
    },
    yAxis: pctAxis(theme, locale),
    series: [
      {
        name: t('exp.fxSplit.price'),
        type: 'bar',
        stack: 'split',
        data: s.price,
        // A surface-coloured edge keeps the two stacked parts visibly apart.
        itemStyle: { color: theme.primary, borderColor: theme.card, borderWidth: 1 },
        barMaxWidth: barWidth,
      },
      {
        name: t('exp.fxSplit.fx'),
        type: 'bar',
        stack: 'split',
        data: s.fx,
        itemStyle: {
          color: theme.accent,
          borderColor: theme.card,
          borderWidth: 1,
          decal: { symbol: 'rect', dashArrayX: [1, 0], dashArrayY: [2, 4] },
        },
        barMaxWidth: barWidth,
      },
      {
        name: t('exp.fxSplit.total'),
        type: 'scatter',
        // A tick a little wider than the bar, where the two parts net out.
        data: s.total,
        symbol: 'rect',
        symbolSize: [quarter ? (phone ? 14 : 30) : phone ? 34 : 48, 3],
        itemStyle: { color: theme.fg },
        z: 5,
      },
      ...(showTotals
        ? [
            {
              // The total's value, written past the end of the stack so it never sits on a bar.
              type: 'scatter',
              silent: true,
              tooltip: { show: false },
              symbolSize: 0,
              data: s.total.map((v, i) => {
                const up = Math.max(s.price[i]!, 0) + Math.max(s.fx[i]!, 0);
                const down = Math.min(s.price[i]!, 0) + Math.min(s.fx[i]!, 0);
                return { value: v >= 0 ? up : down, total: v, label: { position: v >= 0 ? 'top' : 'bottom' } };
              }),
              label: {
                show: true,
                formatter: (p: { data: { total: number } }) => signedPct(p.data.total, locale),
                color: theme.fg,
                fontSize: quarter ? 10 : 11,
                fontWeight: 600,
                backgroundColor: theme.card,
                borderRadius: 3,
                padding: [1, 3],
                distance: 4,
              },
            },
          ]
        : []),
    ],
  };
}

/**
 * #4 Each year's (or quarter's) THB return split into the stocks' USD move and the baht's move, with the whole run
 * since the first holding on top and the USD/THB rates alongside (user feedback: prettier, more useful, by quarter).
 */
export function FxSplitChart({ a, theme, locale, phone }: MoreProps) {
  const { t } = useTranslation();
  const [by, setBy] = useState<SplitPeriod>('year');
  const s = by === 'year' ? a.fxSplit : a.fxSplitQuarter;
  // Chaining every period gives the same since-start split either way; the yearly one is the reference.
  const c = a.fxSplit.cumulative;
  const option = useMemo(() => fxSplitOption({ s, by, t, theme, locale, phone }), [s, by, t, theme, locale, phone]);
  return (
    <ChartCard
      id="exp-fxsplit"
      title={t('exp.fxSplit.title')}
      info={t('exp.fxSplit.info')}
      empty={s.periods.length === 0 ? t('exp.noTrades') : null}
      extra={s.periods.length > 0 ? <PeriodToggle by={by} onChange={setBy} /> : undefined}
      table={() => ({
        columns: [
          t(by === 'year' ? 'exp.yearly.year' : 'exp.fxSplit.quarter'),
          t('exp.fxSplit.price'),
          t('exp.fxSplit.fx'),
          t('exp.fxSplit.total'),
          t('exp.fxSplit.rateFrom'),
          t('exp.fxSplit.rateTo'),
        ],
        rows: [
          ...s.periods.map((k, i) => [
            periodTitle(k),
            signedPct(s.price[i]!, locale),
            signedPct(s.fx[i]!, locale),
            signedPct(s.total[i]!, locale),
            rateText(s.rateFrom[i] ?? null),
            rateText(s.rateTo[i] ?? null),
          ]),
          [
            t('exp.fxSplit.sinceStart'),
            signedPct(c.price, locale),
            signedPct(c.fx, locale),
            signedPct(c.total, locale),
            rateText(c.rateFrom),
            rateText(c.rateTo),
          ],
        ],
      })}
    >
      {(ref) => (
        <div className="space-y-3">
          <div data-testid="fxsplit-summary">
            <p className="mb-1.5 text-xs font-medium text-muted-foreground">
              {t('exp.fxSplit.sinceStartRange', { from: a.fxSplit.periods[0], to: a.fxSplit.periods.at(-1) })}
            </p>
            {/* Phone: the total on its own row, its two parts side by side under it. */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <SplitStat
                label={t('exp.fxSplit.totalShort')}
                value={signedPct(c.total, locale)}
                swatch={theme.fg}
                className="col-span-2 sm:col-span-1"
                // What +39.9% means in money terms: 100 baht at the start grown by the chained return.
                note={t('exp.fxSplit.totalNote', { v: money((1 + c.total) * 100, locale, 1) })}
              />
              <SplitStat
                label={t('exp.fxSplit.priceShort')}
                value={signedPct(c.price, locale)}
                swatch={theme.primary}
              />
              <SplitStat label={t('exp.fxSplit.fxShort')} value={signedPct(c.fx, locale)} swatch={theme.accent} />
            </div>
            <p className="mt-1.5 text-xs text-muted-foreground">
              <span className="tabular-nums">
                USD/THB {rateText(c.rateFrom)} → {rateText(c.rateTo)}
              </span>
              {' · '}
              {bahtNote(t, locale, c.rateFrom, c.rateTo)}
            </p>
          </div>
          <EChart
            ref={ref}
            option={option}
            height={chartHeight(phone, 300)}
            label={t('exp.fxSplit.title')}
            theme={theme}
            testId="chart-exp-fxsplit"
          />
        </div>
      )}
    </ChartCard>
  );
}
