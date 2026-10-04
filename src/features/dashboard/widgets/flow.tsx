import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ChartCard } from '../ChartCard';
import { EChart } from '../charts/EChart';
import { axisStyle, chartHeight, compact, currencySymbol, money, monthLabel, pct, tooltipStyle } from '../fmt';
import { OTHER } from '../model';
import { colorOf, type WidgetProps } from './types';

const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

/** #2 Calendar heatmap of THB (or USD) bought per day; click a day to see its trades (spec §6.2). */
export function HeatmapWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const years = m.heatmap.years;
  const [picked, setPicked] = useState<number | null>(null);
  const year = picked !== null && years.includes(picked) ? picked : (years.at(-1) ?? new Date().getFullYear());
  const days = m.heatmap.days.filter(([d]) => d.startsWith(String(year)));
  const max = Math.max(1, ...days.map(([, v]) => v));
  const sym = currencySymbol(m.currency);
  const option = useMemo(
    () => ({
      tooltip: {
        ...tooltipStyle(theme),
        formatter: (p: { value: [string, number] }) => `${p.value[0]}<br/>${sym}${money(p.value[1], locale)}`,
      },
      visualMap: {
        min: 0,
        max,
        show: false,
        inRange: { color: [theme.dark ? '#1f3b36' : '#d9f2ea', theme.primary] },
      },
      calendar: {
        range: String(year),
        orient: phone ? 'vertical' : 'horizontal',
        cellSize: phone ? [14, 14] : ['auto', 16],
        top: phone ? 30 : 24,
        left: phone ? 30 : 36,
        right: phone ? 10 : 12,
        itemStyle: { color: theme.card, borderColor: theme.border, borderWidth: 1 },
        splitLine: { lineStyle: { color: theme.muted, width: 1 } },
        yearLabel: { show: false },
        dayLabel: {
          color: theme.muted,
          fontSize: 10,
          nameMap: locale === 'th' ? ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'] : 'en',
        },
        monthLabel: { color: theme.muted, fontSize: 10, nameMap: locale === 'th' ? TH_MONTHS : 'en' },
      },
      series: [{ type: 'heatmap', coordinateSystem: 'calendar', data: days }],
    }),
    [theme, year, days, max, phone, locale, sym],
  );

  return (
    <ChartCard
      id="heatmap"
      title={t('dash.heatmap.title')}
      info={t('dash.heatmap.info')}
      empty={years.length === 0 ? t('dash.empty.noBuys') : null}
      className="col-span-full"
      table={() => ({
        columns: [t('dash.col.date'), t('dash.col.amount', { ccy: m.currency })],
        rows: days.map(([d, v]) => [d, money(v, locale)]),
      })}
      extra={
        years.length > 1 && (
          <select
            className="h-8 rounded-lg border bg-background px-2 text-sm"
            value={year}
            onChange={(e) => setPicked(Number(e.target.value))}
            aria-label={t('dash.heatmap.year')}
            data-testid="heatmap-year"
          >
            {years.map((y) => (
              <option key={y} value={y}>
                {locale === 'th' ? y + 543 : y}
              </option>
            ))}
          </select>
        )
      }
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={phone ? 700 : 150}
          label={t('dash.heatmap.title')}
          theme={theme}
          testId="chart-heatmap"
          onClick={(p) => {
            const v = p.value as [string, number] | undefined;
            if (v?.[0]) navigate(`/transactions?date=${v[0]}`);
          }}
        />
      )}
    </ChartCard>
  );
}

/** Months × tickers for #3 (bought) and the monthly sales next to it. */
function MonthlyBarsWidget({ m, theme, locale, phone, sells }: WidgetProps & { sells: boolean }) {
  const { t } = useTranslation();
  const data = sells ? m.monthlySells : m.monthly;
  const key = sells ? 'monthlySell' : 'monthly';
  const title = t(`dash.${key}.title`, { ccy: m.currency });
  const name = (s: string) => (s === OTHER ? t('dash.other') : s);
  const option = useMemo(
    () => ({
      tooltip: { ...tooltipStyle(theme), trigger: 'axis' },
      legend: { type: 'scroll', top: 0, textStyle: { color: theme.muted } },
      grid: { left: 8, right: 8, top: 36, bottom: 28, containLabel: true },
      xAxis: { type: 'category', data: data.months.map((x) => monthLabel(x, locale)), ...axisStyle(theme) },
      yAxis: [
        {
          type: 'value',
          ...axisStyle(theme),
          axisLabel: { ...axisStyle(theme).axisLabel, formatter: (v: number) => compact(v, locale) },
        },
        {
          type: 'value',
          ...axisStyle(theme),
          splitLine: { show: false },
          axisLabel: { ...axisStyle(theme).axisLabel, formatter: (v: number) => compact(v, locale) },
        },
      ],
      dataZoom: data.months.length > 18 ? [{ type: 'inside', startValue: data.months.length - 18 }] : [],
      series: [
        ...data.series.map((s) => ({
          name: s.name === OTHER ? t('dash.other') : s.name,
          type: 'bar',
          stack: 'm',
          data: s.data,
          itemStyle: { color: s.name === OTHER ? theme.muted : colorOf(m.colors, theme, s.name) },
        })),
        {
          name: t('dash.monthly.cumulative'),
          type: 'line',
          yAxisIndex: 1,
          data: data.cumulative,
          symbol: 'none',
          lineStyle: { width: 2, color: theme.fg },
          itemStyle: { color: theme.fg },
        },
      ],
    }),
    [data, theme, locale, t, m.colors],
  );
  return (
    <ChartCard
      id={key}
      title={title}
      info={t(`dash.${key}.info`)}
      empty={data.series.length === 0 ? t(sells ? 'dash.empty.noSells' : 'dash.empty.noBuys') : null}
      table={() => ({
        columns: [t('dash.col.month'), ...data.series.map((s) => name(s.name)), t('dash.monthly.cumulative')],
        rows: data.months.map((mo, i) => [
          monthLabel(mo, locale),
          ...data.series.map((s) => money(s.data[i]!, locale)),
          money(data.cumulative[i]!, locale),
        ]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={chartHeight(phone, sells ? 260 : 320)}
          label={title}
          theme={theme}
          testId={`chart-${key}`}
        />
      )}
    </ChartCard>
  );
}

/** #3 Monthly invested, stacked by ticker (top 8 + other), with the cumulative line. */
export const MonthlyWidget = (p: WidgetProps) => <MonthlyBarsWidget {...p} sells={false} />;

/** Monthly sales (net received), stacked by ticker, with the cumulative line. */
export const MonthlySellWidget = (p: WidgetProps) => <MonthlyBarsWidget {...p} sells />;

/** #10 Cumulative capital in THB vs USD: the gap between the lines is the currency effect. */
export function CapitalWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  const offshore = m.kpis.investedOther !== null;
  const option = useMemo(
    () => ({
      tooltip: { ...tooltipStyle(theme), trigger: 'axis' },
      legend: { top: 0, textStyle: { color: theme.muted } },
      grid: { left: 8, right: 8, top: 32, bottom: 8, containLabel: true },
      xAxis: { type: 'time', ...axisStyle(theme), splitLine: { show: false } },
      yAxis: [
        {
          type: 'value',
          name: 'THB',
          ...axisStyle(theme),
          axisLabel: { ...axisStyle(theme).axisLabel, formatter: (v: number) => compact(v, locale) },
        },
        ...(offshore
          ? [
              {
                type: 'value',
                name: 'USD',
                ...axisStyle(theme),
                splitLine: { show: false },
                axisLabel: { ...axisStyle(theme).axisLabel, formatter: (v: number) => compact(v, locale) },
              },
            ]
          : []),
      ],
      series: [
        {
          name: 'THB',
          type: 'line',
          step: 'end',
          symbol: 'none',
          data: m.capital.dates.map((d, i) => [d, m.capital.thb[i]]),
          lineStyle: { color: theme.primary },
          itemStyle: { color: theme.primary },
        },
        ...(offshore
          ? [
              {
                name: 'USD',
                type: 'line',
                step: 'end',
                symbol: 'none',
                yAxisIndex: 1,
                data: m.capital.dates.map((d, i) => [d, m.capital.ccy[i]]),
                lineStyle: { color: theme.accent },
                itemStyle: { color: theme.accent },
              },
            ]
          : []),
      ],
    }),
    [m.capital, theme, locale, offshore],
  );
  return (
    <ChartCard
      id="capital"
      title={t('dash.capital.title')}
      info={t('dash.capital.info')}
      empty={m.capital.dates.length === 0 ? t('dash.empty.noTrades') : null}
      className="col-span-full lg:col-span-6"
      table={() => ({
        columns: [t('dash.col.date'), 'THB', ...(offshore ? ['USD'] : [])],
        rows: m.capital.dates.map((d, i) => [
          d,
          money(m.capital.thb[i]!, locale),
          ...(offshore ? [money(m.capital.ccy[i]!, locale)] : []),
        ]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={chartHeight(phone, 280)}
          label={t('dash.capital.title')}
          theme={theme}
          testId="chart-capital"
        />
      )}
    </ChartCard>
  );
}

/** Dime's 0.01 USD/share commission for shares under 6.67 USD started on 18 Sep 2023 (spec §6.2 #8). */
const FEE_POLICY_MONTH = '2023-09';

/** #8 Fees per month (THB) with fee % of traded value. */
export function FeesWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  const option = useMemo(
    () => ({
      tooltip: { ...tooltipStyle(theme), trigger: 'axis' },
      legend: { top: 0, textStyle: { color: theme.muted } },
      grid: { left: 8, right: 8, top: 32, bottom: 8, containLabel: true },
      xAxis: {
        type: 'category',
        data: m.fees.months,
        ...axisStyle(theme),
        axisLabel: { ...axisStyle(theme).axisLabel, formatter: (v: string) => monthLabel(v, locale) },
      },
      yAxis: [
        { type: 'value', name: 'THB', ...axisStyle(theme) },
        {
          type: 'value',
          ...axisStyle(theme),
          splitLine: { show: false },
          axisLabel: { ...axisStyle(theme).axisLabel, formatter: (v: number) => pct(v, locale, 2) },
        },
      ],
      series: [
        {
          name: t('dash.fees.fee'),
          type: 'bar',
          data: m.fees.fee,
          itemStyle: { color: theme.accent },
          ...(m.fees.months.includes(FEE_POLICY_MONTH)
            ? {
                markLine: {
                  symbol: 'none',
                  label: { formatter: t('dash.fees.policy'), color: theme.muted },
                  lineStyle: { color: theme.muted, type: 'dashed' },
                  data: [{ xAxis: FEE_POLICY_MONTH }],
                },
              }
            : {}),
        },
        {
          name: t('dash.fees.pct'),
          type: 'line',
          yAxisIndex: 1,
          data: m.fees.pct,
          symbol: 'circle',
          symbolSize: 5,
          lineStyle: { color: theme.fg },
          itemStyle: { color: theme.fg },
        },
      ],
    }),
    [m.fees, theme, locale, t],
  );
  return (
    <ChartCard
      id="fees"
      title={t('dash.fees.title')}
      info={t('dash.fees.info')}
      empty={m.fees.months.length === 0 ? t('dash.empty.noTrades') : null}
      className="col-span-full lg:col-span-6"
      table={() => ({
        columns: [t('dash.col.month'), t('dash.fees.fee'), t('dash.fees.pct')],
        rows: m.fees.months.map((mo, i) => [
          monthLabel(mo, locale),
          money(m.fees.fee[i]!, locale),
          pct(m.fees.pct[i]!, locale, 3),
        ]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={chartHeight(phone, 280)}
          label={t('dash.fees.title')}
          theme={theme}
          testId="chart-fees"
        />
      )}
    </ChartCard>
  );
}

/** #9 Effective FX paid on each buy vs the BOT rate printed in the documents. */
export function FxWidget({ m, theme, phone }: WidgetProps) {
  const { t } = useTranslation();
  const option = useMemo(
    () => ({
      tooltip: { ...tooltipStyle(theme), trigger: 'item' },
      legend: { top: 0, textStyle: { color: theme.muted } },
      grid: { left: 8, right: 8, top: 32, bottom: 8, containLabel: true },
      xAxis: { type: 'time', ...axisStyle(theme), splitLine: { show: false } },
      yAxis: {
        type: 'value',
        scale: true,
        ...axisStyle(theme),
        axisLabel: { ...axisStyle(theme).axisLabel, formatter: (v: number) => v.toFixed(2) },
      },
      series: [
        {
          name: t('dash.fx.paid'),
          type: 'scatter',
          symbolSize: 5,
          data: m.fx.days.map(([d, v, n]) => ({ value: [d, v], name: String(n) })),
          itemStyle: { color: theme.info, opacity: 0.7 },
        },
        {
          name: t('dash.fx.bot'),
          type: 'line',
          step: 'end',
          symbol: 'none',
          data: m.fx.bot,
          lineStyle: { color: theme.accent, width: 2 },
          itemStyle: { color: theme.accent },
        },
      ],
    }),
    [m.fx, theme, t],
  );
  return (
    <ChartCard
      id="fx"
      title={t('dash.fx.title')}
      info={t('dash.fx.info')}
      empty={m.fx.days.length === 0 ? t('dash.empty.noFx') : null}
      className="col-span-full lg:col-span-6"
      table={() => ({
        columns: [t('dash.col.date'), t('dash.col.buys'), t('dash.fx.paid')],
        rows: m.fx.days.map(([d, v, n]) => [d, n, v.toFixed(4)]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={chartHeight(phone, 280)}
          label={t('dash.fx.title')}
          theme={theme}
          testId="chart-fx"
        />
      )}
    </ChartCard>
  );
}
