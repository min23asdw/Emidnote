import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ChartCard } from '../ChartCard';
import { EChart } from '../charts/EChart';
import type { ChartTheme } from '../charts/theme';
import { DECAL, decalStyle, type Decal } from '../charts/decals';
import { axisLabelFmt, axisStyle, chartHeight, compact, currencySymbol, money, pct, shadowTooltip } from '../fmt';
import type { IncomeYear } from '../yearlyModel';
import type { WidgetProps } from './types';

/** Yearly statements (model `income`, `costDrag`; see yearlyModel.ts). */

type IncomeKey = 'gain' | 'dividends' | 'interest' | 'loss' | 'wht' | 'thaiTax';

/** Money in to the right, money out to the left. Fees are not stacked: they are already inside the realized result. */
const INCOME_SERIES: { key: IncomeKey; decal: Decal; color: (t: ChartTheme) => string }[] = [
  { key: 'gain', decal: DECAL.solid, color: (t) => t.positive },
  { key: 'dividends', decal: DECAL.dots, color: (t) => t.info },
  { key: 'interest', decal: DECAL.across, color: (t) => t.palette[3] ?? t.info },
  { key: 'loss', decal: DECAL.diagUp, color: (t) => t.negative },
  { key: 'wht', decal: DECAL.diagDown, color: (t) => t.palette[6] ?? t.negative },
  { key: 'thaiTax', decal: DECAL.upright, color: (t) => t.palette[8] ?? t.negative },
];

const signed = (y: IncomeYear, key: IncomeKey): number => {
  const v = y[key] ?? 0;
  return key === 'gain' || key === 'loss' || key === 'dividends' || key === 'interest' ? v : -v;
};

/** Per tax year: what came in (right) and went out (left), with the net as a diamond. */
export function IncomeWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  const sym = currencySymbol(m.currency);
  const inc = m.income;
  const shown = useMemo(() => INCOME_SERIES.filter((s) => inc.years.some((y) => (y[s.key] ?? 0) !== 0)), [inc]);
  const option = useMemo(
    () => ({
      tooltip: {
        ...shadowTooltip(theme),
        formatter: (ps: { dataIndex: number }[]) => {
          const y = inc.years[ps[0]?.dataIndex ?? 0]!;
          const rows = shown.map((s) => `${t(`dash.income.${s.key}`)}: ${sym}${money(signed(y, s.key), locale)}`);
          const fees = y.fees ? [`<i>${t('dash.income.fees')}: ${sym}${money(-y.fees, locale)}</i>`] : [];
          return [
            String(y.year),
            ...rows,
            `<b>${t('dash.income.net')}: ${sym}${money(y.net, locale)}</b>`,
            ...fees,
          ].join('<br/>');
        },
      },
      legend: { top: 0, textStyle: { color: theme.fg } },
      grid: { left: 8, right: 16, top: phone ? 56 : 32, bottom: 8, containLabel: true },
      yAxis: { type: 'category', inverse: true, data: inc.years.map((y) => String(y.year)), ...axisStyle(theme) },
      xAxis: { type: 'value', ...axisStyle(theme), axisLabel: axisLabelFmt(theme, (v: number) => compact(v, locale)) },
      series: [
        ...shown.map((s) => ({
          name: t(`dash.income.${s.key}`),
          type: 'bar',
          stack: 'inc',
          barMaxWidth: 28,
          data: inc.years.map((y) => signed(y, s.key)),
          itemStyle: { color: s.color(theme), ...decalStyle(s.decal, theme) },
        })),
        {
          name: t('dash.income.net'),
          type: 'scatter',
          symbol: 'diamond',
          symbolSize: 14,
          z: 5,
          data: inc.years.map((y) => y.net),
          itemStyle: { color: theme.fg, borderColor: theme.card, borderWidth: 1 },
          label: {
            show: !phone,
            position: 'right',
            color: theme.fg,
            fontSize: 10,
            formatter: (p: { value: number }) => compact(p.value, locale),
          },
        },
      ],
    }),
    [inc, shown, theme, locale, phone, sym, t],
  );
  return (
    <ChartCard
      id="income"
      title={t('dash.income.title')}
      info={`${t('dash.income.info')}${inc.taxKnown ? '' : ` ${t('dash.income.noTax')}`}`}
      empty={inc.years.length === 0 ? t('dash.empty.noTrades') : null}
      className="col-span-full lg:col-span-6"
      table={() => ({
        columns: [
          t('dash.income.year'),
          ...INCOME_SERIES.map((s) => t(`dash.income.${s.key}`)),
          t('dash.income.net'),
          t('dash.income.fees'),
        ],
        rows: inc.years.map((y) => [
          y.year,
          ...INCOME_SERIES.map((s) => (y[s.key] === null ? '–' : money(signed(y, s.key), locale))),
          money(y.net, locale),
          money(-y.fees, locale),
        ]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={Math.max(chartHeight(phone, 240), inc.years.length * 56 + 80)}
          label={t('dash.income.title')}
          theme={theme}
          testId="chart-income"
        />
      )}
    </ChartCard>
  );
}

const COST_SERIES = ['fees', 'fxSpread', 'wht', 'thaiTax'] as const;
/** Withholding and Thai tax keep the income chart's patterns. */
const COST_DECALS: Record<(typeof COST_SERIES)[number], Decal> = {
  fees: DECAL.solid,
  fxSpread: DECAL.dots,
  wht: DECAL.diagDown,
  thaiTax: DECAL.upright,
};

/** What fees, the FX spread and taxes took per year; the share of the average capital is printed on each bar. */
export function CostDragWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  const sym = currencySymbol(m.currency);
  const c = m.costDrag;
  const option = useMemo(() => {
    const colors = [theme.accent, theme.info, theme.palette[6] ?? theme.negative, theme.palette[8] ?? theme.negative];
    return {
      tooltip: {
        ...shadowTooltip(theme),
        formatter: (ps: { dataIndex: number }[]) => {
          const i = ps[0]?.dataIndex ?? 0;
          return [
            String(c.years[i]),
            ...COST_SERIES.map((k) => `${t(`dash.costDrag.${k}`)}: ${sym}${money(c[k][i]!, locale)}`),
            `<b>${t('dash.costDrag.total')}: ${sym}${money(c.total[i]!, locale)}</b>`,
            `${t('dash.costDrag.pct')}: ${pct(c.pct[i] ?? null, locale, 2)}`,
          ].join('<br/>');
        },
      },
      legend: { top: 0, textStyle: { color: theme.fg } },
      grid: { left: 8, right: 8, top: phone ? 56 : 32, bottom: 8, containLabel: true },
      xAxis: { type: 'category', data: c.years.map(String), ...axisStyle(theme) },
      yAxis: { type: 'value', ...axisStyle(theme), axisLabel: axisLabelFmt(theme, (v: number) => compact(v, locale)) },
      series: [
        ...COST_SERIES.map((k, i) => ({
          name: t(`dash.costDrag.${k}`),
          type: 'bar',
          stack: 'cost',
          barMaxWidth: 40,
          data: c[k],
          itemStyle: { color: colors[i], ...decalStyle(COST_DECALS[k], theme) },
        })),
        {
          // Only a label at the top of each stack: the share of the year's average capital (no second axis).
          type: 'scatter',
          symbolSize: 0,
          silent: true,
          data: c.total,
          label: {
            show: true,
            position: 'top',
            color: theme.fg,
            fontSize: 10,
            formatter: (p: { dataIndex: number }) => pct(c.pct[p.dataIndex] ?? null, locale, 2),
          },
        },
      ],
    };
  }, [c, theme, locale, phone, sym, t]);
  return (
    <ChartCard
      id="costDrag"
      title={t('dash.costDrag.title')}
      info={t('dash.costDrag.info')}
      empty={c.years.length === 0 ? t('dash.empty.noTrades') : null}
      className="col-span-full lg:col-span-6"
      table={() => ({
        columns: [
          t('dash.income.year'),
          ...COST_SERIES.map((k) => t(`dash.costDrag.${k}`)),
          t('dash.costDrag.total'),
          t('dash.costDrag.capital'),
          t('dash.costDrag.pct'),
        ],
        rows: c.years.map((y, i) => [
          y,
          ...COST_SERIES.map((k) => money(c[k][i]!, locale)),
          money(c.total[i]!, locale),
          money(c.capital[i]!, locale),
          pct(c.pct[i] ?? null, locale, 2),
        ]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={chartHeight(phone, 280)}
          label={t('dash.costDrag.title')}
          theme={theme}
          testId="chart-costDrag"
        />
      )}
    </ChartCard>
  );
}
