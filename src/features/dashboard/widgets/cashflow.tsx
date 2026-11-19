import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { ChartCard } from '../ChartCard';
import { EChart } from '../charts/EChart';
import type { ChartTheme } from '../charts/theme';
import { DECAL, decalStyle, type Decal } from '../charts/decals';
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
} from '../fmt';
import type { CashFlowModel } from '../cashModel';
import type { WidgetProps } from './types';

/** Money in and out per month (model `cashFlow`) and what was brought into Thailand (model `remit`). */

type FlowKey = 'deposits' | 'sales' | 'dividends' | 'buys' | 'withdrawals' | 'remitted';

/**
 * Money in above zero, out below. Neutral categorical colours per kind, never the P&L tokens: sale proceeds are money
 * in, not profit, so they must not be green. Buys and sales use the same colours as the P&L activity chart
 * (buys primary, sales accent). Every "out" series is hatched (each its own angle), so colour is never the only cue.
 */
const FLOWS: { key: FlowKey; out: boolean; decal: Decal; color: (t: ChartTheme) => string }[] = [
  { key: 'deposits', out: false, decal: DECAL.solid, color: (t) => t.palette[0] ?? t.primary },
  { key: 'sales', out: false, decal: DECAL.across, color: (t) => t.accent },
  { key: 'dividends', out: false, decal: DECAL.dots, color: (t) => t.info },
  { key: 'buys', out: true, decal: DECAL.diagUp, color: (t) => t.primary },
  { key: 'withdrawals', out: true, decal: DECAL.diagDown, color: (t) => t.palette[7] ?? t.muted },
  { key: 'remitted', out: true, decal: DECAL.upright, color: (t) => t.palette[3] ?? t.muted },
];

function cashFlowOption(
  c: CashFlowModel,
  theme: ChartTheme,
  locale: WidgetProps['locale'],
  phone: boolean,
  t: TFunction,
  sym: string,
) {
  const shown = FLOWS.filter((f) => c[f.key].some((v) => v !== 0));
  const labels = c.months.map((m) => monthLabel(m, locale));
  const hasIdle = c.idle.some((v) => v !== null);
  return {
    tooltip: {
      ...shadowTooltip(theme),
      formatter: (ps: { dataIndex: number }[]) => {
        const i = ps[0]?.dataIndex ?? 0;
        const rows = shown.map((f) => `${t(`dash.cashflow.${f.key}`)}: ${sym}${money(c[f.key][i]!, locale)}`);
        const idle = hasIdle ? [`${t('dash.cashflow.idle')}: ${pct(c.idle[i] ?? null, locale)}`] : [];
        return [labels[i], ...rows, ...idle].join('<br/>');
      },
    },
    legend: { top: 0, textStyle: { color: theme.fg } },
    axisPointer: { link: [{ xAxisIndex: 'all' }] },
    grid: [
      { left: 8, right: 8, top: phone ? 64 : 36, height: hasIdle ? '52%' : '78%', containLabel: true },
      ...(hasIdle ? [{ left: 8, right: 8, bottom: 8, height: '18%', containLabel: true }] : []),
    ],
    xAxis: [
      {
        type: 'category',
        gridIndex: 0,
        data: labels,
        ...axisStyle(theme),
        axisLabel: { show: !hasIdle, color: theme.muted },
      },
      ...(hasIdle ? [{ type: 'category', gridIndex: 1, data: labels, ...axisStyle(theme) }] : []),
    ],
    yAxis: [
      {
        type: 'value',
        gridIndex: 0,
        ...axisStyle(theme),
        axisLabel: axisLabelFmt(theme, (v: number) => compact(v, locale)),
      },
      ...(hasIdle
        ? [
            {
              type: 'value',
              gridIndex: 1,
              min: 0,
              max: 1,
              splitNumber: 2,
              name: t('dash.cashflow.idle'),
              nameTextStyle: { color: theme.muted, align: 'left' },
              ...axisStyle(theme),
              axisLabel: axisLabelFmt(theme, (v: number) => pct(v, locale, 0)),
            },
          ]
        : []),
    ],
    series: [
      ...shown.map((f) => ({
        name: t(`dash.cashflow.${f.key}`),
        type: 'bar',
        stack: 'flow',
        barMaxWidth: 24,
        data: c[f.key],
        itemStyle: { color: f.color(theme), ...decalStyle(f.decal, theme) },
      })),
      ...(hasIdle
        ? [
            {
              name: t('dash.cashflow.idle'),
              type: 'line',
              xAxisIndex: 1,
              yAxisIndex: 1,
              step: 'end',
              symbol: 'none',
              connectNulls: false,
              data: c.idle,
              lineStyle: { color: theme.fg, width: 1.5 },
              areaStyle: { color: theme.muted, opacity: 0.2 },
            },
          ]
        : []),
    ],
  };
}

export function CashFlowWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  const sym = currencySymbol(m.currency);
  const c = m.cashFlow;
  const option = useMemo(() => cashFlowOption(c, theme, locale, phone, t, sym), [c, theme, locale, phone, t, sym]);
  const empty = c.months.length === 0 ? t('dash.empty.noTrades') : null;
  return (
    <ChartCard
      id="cashflow"
      title={t('dash.cashflow.title')}
      info={`${t('dash.cashflow.info')}${c.hasMovements ? '' : ` ${t('dash.cashflow.noMovements')}`}`}
      empty={empty}
      className="col-span-full lg:col-span-8"
      table={() => ({
        columns: [t('dash.col.month'), ...FLOWS.map((f) => t(`dash.cashflow.${f.key}`)), t('dash.cashflow.idle')],
        rows: c.months.map((mo, i) => [
          monthLabel(mo, locale),
          ...FLOWS.map((f) => money(c[f.key][i]!, locale)),
          pct(c.idle[i] ?? null, locale),
        ]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={chartHeight(phone, 340)}
          label={t('dash.cashflow.title')}
          theme={theme}
          testId="chart-cashflow"
        />
      )}
    </ChartCard>
  );
}

const POOL_STYLE: Record<string, { color: (t: ChartTheme) => string; decal: Decal }> = {
  PRE2024: { color: (t) => t.muted, decal: DECAL.solid },
  PRINCIPAL: { color: (t) => t.primary, decal: DECAL.across },
  DIV: { color: (t) => t.info, decal: DECAL.dots },
  GAIN: { color: (t) => t.positive, decal: DECAL.diagUp },
  INTEREST: { color: (t) => t.palette[3] ?? t.info, decal: DECAL.upright },
};
const poolStyle = (kind: string) => POOL_STYLE[kind] ?? { color: (t: ChartTheme) => t.fg, decal: DECAL.solid };

/** Up to this many months the history is too short for an area chart: one 100% bar of the totals instead. */
export const REMIT_COMPACT_MONTHS = 3;

type RemitModel = WidgetProps['m']['remit'];

/** Cumulative pools over time (a real time series). */
function remitAreaOption(
  r: RemitModel,
  labels: string[],
  theme: ChartTheme,
  locale: WidgetProps['locale'],
  phone: boolean,
  t: TFunction,
) {
  return {
    tooltip: { ...shadowTooltip(theme), trigger: 'axis' },
    legend: { top: 0, textStyle: { color: theme.fg } },
    grid: { left: 8, right: 8, top: phone ? 56 : 32, bottom: 8, containLabel: true },
    xAxis: { type: 'category', boundaryGap: false, data: labels, ...axisStyle(theme) },
    yAxis: {
      type: 'value',
      min: 0,
      ...axisStyle(theme),
      axisLabel: axisLabelFmt(theme, (v: number) => compact(v, locale)),
    },
    series: r.pools.map((p) => {
      const st = poolStyle(p.kind);
      return {
        name: t(`dash.remit.pool.${p.kind}`),
        type: 'line',
        stack: 'remit',
        step: 'end',
        symbol: 'none',
        data: p.data,
        lineStyle: { width: 1, color: st.color(theme) },
        itemStyle: { color: st.color(theme), ...decalStyle(st.decal, theme) },
        areaStyle: { opacity: 0.55, ...decalStyle(st.decal, theme) },
      };
    }),
  };
}

/** The totals brought home so far, as one horizontal 100% bar split by pool (labelled, patterned). */
function remitShareOption(r: RemitModel, theme: ChartTheme, locale: WidgetProps['locale'], sym: string, t: TFunction) {
  const totals = r.pools.map((p) => p.data.at(-1) ?? 0);
  const sum = totals.reduce((a, b) => a + b, 0);
  return {
    tooltip: {
      ...shadowTooltip(theme),
      trigger: 'item',
      formatter: (q: { seriesName: string; value: number }) =>
        `${q.seriesName}: ${sym}${money(q.value, locale)} (${pct(sum > 0 ? q.value / sum : null, locale, 0)})`,
    },
    legend: { top: 0, textStyle: { color: theme.fg } },
    grid: { left: 8, right: 8, top: 32, bottom: 4 },
    xAxis: { type: 'value', min: 0, max: sum || 1, show: false },
    yAxis: { type: 'category', data: [''], show: false },
    series: r.pools.map((p, i) => {
      const st = poolStyle(p.kind);
      return {
        name: t(`dash.remit.pool.${p.kind}`),
        type: 'bar',
        stack: 'share',
        barWidth: 28,
        data: [totals[i]],
        itemStyle: { color: st.color(theme), borderColor: theme.card, borderWidth: 1, ...decalStyle(st.decal, theme) },
        label: {
          show: sum > 0 && totals[i]! / sum >= 0.12,
          position: 'inside',
          color: theme.fg,
          backgroundColor: theme.card,
          padding: [1, 3],
          borderRadius: 3,
          fontSize: 10,
          formatter: () => pct(sum > 0 ? totals[i]! / sum : null, locale, 0),
        },
      };
    }),
  };
}

/** Money brought into Thailand by allocator pool, with what is still abroad and the latent tax. */
export function RemitWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  const sym = currencySymbol(m.currency);
  const r = m.remit;
  const compactView = r.months.length <= REMIT_COMPACT_MONTHS;
  const labels = useMemo(() => r.months.map((mo) => monthLabel(mo, locale)), [r, locale]);
  const option = useMemo(
    () =>
      compactView ? remitShareOption(r, theme, locale, sym, t) : remitAreaOption(r, labels, theme, locale, phone, t),
    [compactView, r, labels, theme, locale, phone, sym, t],
  );
  const abroad = r.abroad;
  const kpi = abroad ? (
    <dl className="mb-2 grid grid-cols-3 gap-2 text-xs" data-testid="remit-kpi">
      <div>
        <dt className="text-muted-foreground">{t('dash.remit.abroadExempt')}</dt>
        <dd className="font-medium tabular-nums">
          {sym}
          {money(abroad.exempt, locale)}
        </dd>
      </div>
      <div>
        <dt className="text-muted-foreground">{t('dash.remit.abroadIncome')}</dt>
        <dd className="font-medium tabular-nums">
          {sym}
          {money(abroad.income, locale)}
        </dd>
      </div>
      <div>
        <dt className="text-muted-foreground">{t('dash.remit.latent')}</dt>
        <dd className="font-medium tabular-nums">
          {r.latentTax === null ? '–' : `${sym}${money(r.latentTax, locale, 0)}`}{' '}
          <span className="text-muted-foreground">({t('dash.remit.estimate')})</span>
        </dd>
      </div>
    </dl>
  ) : null;
  return (
    <ChartCard
      id="remit"
      title={t('dash.remit.title')}
      info={t('dash.remit.info')}
      empty={r.filtered ? t('dash.remit.wholeOnly') : r.months.length === 0 && !abroad ? t('dash.remit.empty') : null}
      className="col-span-full lg:col-span-4 lg:self-start"
      table={() => ({
        columns: [t('dash.col.month'), ...r.pools.map((p) => t(`dash.remit.pool.${p.kind}`))],
        rows: r.months.map((mo, i) => [monthLabel(mo, locale), ...r.pools.map((p) => money(p.data[i] ?? 0, locale))]),
      })}
    >
      {(ref) => (
        <>
          {kpi}
          {r.pools.length > 0 && (
            <EChart
              ref={ref}
              option={option}
              height={compactView ? (phone ? 96 : 80) : chartHeight(phone, 220)}
              label={t('dash.remit.title')}
              theme={theme}
              testId="chart-remit"
            />
          )}
        </>
      )}
    </ChartCard>
  );
}
