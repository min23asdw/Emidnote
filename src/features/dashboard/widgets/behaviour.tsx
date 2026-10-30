import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ChartCard } from '../ChartCard';
import { EChart } from '../charts/EChart';
import { axisStyle, chartHeight, compact, money, monthLabel, pct, tooltipStyle } from '../fmt';
import { maskCount } from '@/lib/maskState';
import { usePrefs } from '@/app/prefs';
import { colorOf, type WidgetProps } from './types';

/** #6 "ความบ้าช้อน": Dip-Buy Index gauge, buys vs average-cost scatter, and the most frequent dip-buyers. */
export function DbiWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  const { overall, tickers, points } = m.dbi;
  const gauge = useMemo(
    () => ({
      series: [
        {
          type: 'gauge',
          min: 0,
          max: 100,
          startAngle: 200,
          endAngle: -20,
          radius: '95%',
          center: ['50%', '62%'],
          progress: { show: true, width: 14, itemStyle: { color: theme.accent } },
          axisLine: { lineStyle: { width: 14, color: [[1, theme.border]] } },
          axisTick: { show: false },
          splitLine: { show: false },
          axisLabel: { show: false },
          pointer: { show: false },
          anchor: { show: false },
          title: { offsetCenter: [0, '38%'], color: theme.muted, fontSize: 12 },
          detail: {
            offsetCenter: [0, '0%'],
            color: theme.fg,
            fontSize: 30,
            fontWeight: 600,
            formatter: (v: number) => maskCount(v.toFixed(0)),
          },
          data: [{ value: overall ?? 0, name: t('dash.dbi.gaugeName') }],
        },
      ],
    }),
    [overall, theme, t],
  );
  const scatter = useMemo(() => {
    // x = how the buy price compared with the average cost before it: left = cheaper, right = dearer.
    const vsAvg = (p: (typeof points)[number]) => -p.belowAvg;
    const side = (v: number) =>
      Math.abs(v) < 0.0005
        ? t('dash.dbi.atAvg')
        : t(v < 0 ? 'dash.dbi.lower' : 'dash.dbi.higher', { pct: pct(Math.abs(v), locale, Math.abs(v) < 0.1 ? 1 : 0) });
    const dot = (p: (typeof points)[number]) => ({ value: [vsAvg(p), p.amountTHB], name: p.symbol, date: p.date });
    return {
      legend: { top: 0, textStyle: { color: theme.muted } },
      tooltip: {
        ...tooltipStyle(theme),
        formatter: (p: { data: { value: [number, number]; name: string; date: string } }) =>
          `${p.data.name} · ${p.data.date}<br/>${t('dash.dbi.bought')} ${side(p.data.value[0])}<br/>฿${money(p.data.value[1], locale)}`,
      },
      grid: { left: 8, right: 16, top: 32, bottom: 28, containLabel: true },
      xAxis: {
        type: 'value',
        name: t('dash.dbi.axis'),
        nameLocation: 'middle',
        nameGap: 24,
        ...axisStyle(theme),
        axisLabel: {
          ...axisStyle(theme).axisLabel,
          hideOverlap: true,
          // Worded ticks ("สูงกว่า 100%") collide on a phone: signed percentages there, the axis name says what they mean.
          formatter: (v: number) =>
            phone
              ? v === 0
                ? '0'
                : `${v > 0 ? '+' : '−'}${pct(Math.abs(v), locale, 0)}`
              : v === 0
                ? t('dash.dbi.atAvgShort')
                : t(v < 0 ? 'dash.dbi.lowerShort' : 'dash.dbi.higherShort', { pct: pct(Math.abs(v), locale, 0) }),
        },
      },
      yAxis: {
        type: 'value',
        ...axisStyle(theme),
        axisLabel: { ...axisStyle(theme).axisLabel, formatter: (v: number) => compact(v, locale) },
      },
      series: [
        {
          name: t('dash.dbi.legendLower'),
          type: 'scatter',
          symbolSize: 7,
          large: true, // thousands of buys: draw them in one batch
          largeThreshold: 2000,
          itemStyle: { color: theme.positive },
          data: points.filter((p) => vsAvg(p) < 0).map(dot),
          markLine: {
            symbol: 'none',
            silent: true,
            lineStyle: { color: theme.muted, type: 'dashed' },
            data: [{ xAxis: 0 }],
            label: { show: false },
          },
        },
        {
          name: t('dash.dbi.legendHigher'),
          type: 'scatter',
          symbolSize: 7,
          large: true, // thousands of buys: draw them in one batch
          largeThreshold: 2000,
          itemStyle: { color: theme.negative },
          data: points.filter((p) => vsAvg(p) >= 0).map(dot),
        },
      ],
    };
  }, [points, theme, locale, t, phone]);
  const leaders = tickers.filter((x) => x.dbi !== null).slice(0, 5);
  return (
    <ChartCard
      id="dbi"
      title={t('dash.dbi.title')}
      info={t('dash.dbi.info')}
      empty={overall === null ? t('dash.empty.dbi') : null}
      className="col-span-full"
      table={() => ({
        columns: [
          t('dash.col.symbol'),
          t('dash.col.buys'),
          t('dash.dbi.vsLast'),
          t('dash.dbi.vsAvg'),
          'DBI',
          t('dash.dbi.depth'),
        ],
        rows: tickers.map((x) => [
          x.symbol,
          x.buys,
          pct(x.dipVsLast, locale, 0),
          pct(x.dipVsAvg, locale, 0),
          x.dbi === null ? '–' : maskCount(x.dbi.toFixed(0)),
          pct(x.avgDownDepth, locale),
        ]),
      })}
    >
      {(ref) => (
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_minmax(0,1fr)]">
          <EChart
            option={gauge}
            height={phone ? 180 : 220}
            label={`${t('dash.dbi.title')}: ${maskCount((overall ?? 0).toFixed(0))}`}
            theme={theme}
            testId="chart-dbi-gauge"
          />
          <EChart
            ref={ref}
            option={scatter}
            height={chartHeight(phone, 240)}
            label={t('dash.dbi.scatter')}
            theme={theme}
            testId="chart-dbi-scatter"
          />
          <div className="md:col-span-2 xl:col-span-1">
            <p className="mb-1 text-sm font-medium">{t('dash.dbi.leaders')}</p>
            <ol className="space-y-1 text-sm" data-testid="dbi-leaders">
              {leaders.map((x, i) => (
                <li key={x.symbol} className="flex items-center justify-between gap-2">
                  <span>
                    <span className="num text-muted-foreground">{i + 1}.</span> {x.symbol}
                  </span>
                  <span className="num">
                    {maskCount(x.dbi!.toFixed(0))}{' '}
                    <span className="text-xs text-muted-foreground">({maskCount(x.buys)}×)</span>
                  </span>
                </li>
              ))}
            </ol>
            <p className="mt-3 text-xs text-muted-foreground">{t('dash.dbi.offline')}</p>
          </div>
        </div>
      )}
    </ChartCard>
  );
}

/** #7 DCA consistency per ticker, and the months with no buy at all. */
export function DcaWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  const scores = m.dca.scores.slice(0, 15);
  const option = useMemo(
    () => ({
      tooltip: { ...tooltipStyle(theme), trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { left: 8, right: 24, top: 8, bottom: 8, containLabel: true },
      xAxis: { type: 'value', min: 0, max: 100, ...axisStyle(theme) },
      yAxis: { type: 'category', inverse: true, data: scores.map((s) => s.symbol), ...axisStyle(theme) },
      series: [
        {
          type: 'bar',
          data: scores.map((s) => ({
            value: Number(s.score.toFixed(1)),
            itemStyle: { color: colorOf(m.colors, theme, s.symbol) },
          })),
          itemStyle: { borderRadius: [0, 4, 4, 0] },
          label: { show: true, position: 'right', color: theme.muted, fontSize: 10 },
        },
      ],
    }),
    [scores, theme, m.colors],
  );
  return (
    <ChartCard
      id="dca"
      title={t('dash.dca.title')}
      info={t('dash.dca.info')}
      empty={scores.length === 0 ? t('dash.empty.dca') : null}
      className="col-span-full lg:col-span-6"
      table={() => ({
        columns: [
          t('dash.col.symbol'),
          t('dash.dca.days'),
          t('dash.dca.cvGap'),
          t('dash.dca.cvAmt'),
          t('dash.dca.score'),
        ],
        rows: m.dca.scores.map((s) => [
          s.symbol,
          s.buyDays,
          s.cvGap.toFixed(2),
          s.cvAmount.toFixed(2),
          maskCount(s.score.toFixed(0)),
        ]),
      })}
    >
      {(ref) => (
        <>
          <EChart
            ref={ref}
            option={option}
            height={Math.max(chartHeight(phone, 200), scores.length * 22 + 20)}
            label={t('dash.dca.title')}
            theme={theme}
            testId="chart-dca"
          />
          <p className="mt-2 text-xs text-muted-foreground" data-testid="gap-months">
            {m.dca.gapMonths.length === 0
              ? t('dash.dca.noGaps')
              : t('dash.dca.gaps', { months: m.dca.gapMonths.map((x) => monthLabel(x, locale)).join(', ') })}
          </p>
        </>
      )}
    </ChartCard>
  );
}

/** #12a Trade size histogram (THB, log bins). */
export function SizesWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  // The bin names are text baked into the option, so they (and the option) are rebuilt when mask mode changes.
  const mask = usePrefs((s) => s.mask);
  const label = useCallback(
    (b: { from: number; to: number | null }) =>
      b.to === null ? `≥ ${compact(b.from, locale)}` : `${compact(b.from, locale)}–${compact(b.to, locale)}`,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- compact() reads the mask flag
    [locale, mask],
  );
  const bins = m.sizes;
  const option = useMemo(
    () => ({
      tooltip: { ...tooltipStyle(theme), trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { left: 8, right: 8, top: 16, bottom: 8, containLabel: true },
      xAxis: {
        type: 'category',
        data: bins.map(label),
        ...axisStyle(theme),
      },
      yAxis: { type: 'value', minInterval: 1, ...axisStyle(theme) },
      series: [
        { type: 'bar', data: bins.map((b) => b.count), itemStyle: { color: theme.info, borderRadius: [4, 4, 0, 0] } },
      ],
    }),
    [bins, theme, label],
  );
  return (
    <ChartCard
      id="sizes"
      title={t('dash.sizes.title')}
      info={t('dash.sizes.info')}
      empty={m.kpis.buys === 0 ? t('dash.empty.noBuys') : null}
      className="col-span-full lg:col-span-4"
      table={() => ({ columns: [t('dash.sizes.bin'), t('dash.col.buys')], rows: bins.map((b) => [label(b), b.count]) })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={chartHeight(phone, 220)}
          label={t('dash.sizes.title')}
          theme={theme}
          testId="chart-sizes"
        />
      )}
    </ChartCard>
  );
}

/** #12b Buys per weekday (documents have no time of day, so no hourly heatmap). */
export function WeekdayWidget({ m, theme, phone }: WidgetProps) {
  const { t } = useTranslation();
  const days = useMemo(() => t('dash.weekdays', { returnObjects: true }) as string[], [t]);
  const option = useMemo(
    () => ({
      tooltip: { ...tooltipStyle(theme), trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { left: 8, right: 8, top: 16, bottom: 8, containLabel: true },
      xAxis: { type: 'category', data: days, ...axisStyle(theme) },
      yAxis: { type: 'value', minInterval: 1, ...axisStyle(theme) },
      series: [{ type: 'bar', data: m.weekdays, itemStyle: { color: theme.primary, borderRadius: [4, 4, 0, 0] } }],
    }),
    [m.weekdays, theme, days],
  );
  return (
    <ChartCard
      id="weekday"
      title={t('dash.weekday.title')}
      info={t('dash.weekday.info')}
      empty={m.kpis.buys === 0 ? t('dash.empty.noBuys') : null}
      className="col-span-full lg:col-span-4"
      table={() => ({
        columns: [t('dash.weekday.day'), t('dash.col.buys')],
        rows: days.map((d, i) => [d, m.weekdays[i] ?? 0]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={chartHeight(phone, 220)}
          label={t('dash.weekday.title')}
          theme={theme}
          testId="chart-weekday"
        />
      )}
    </ChartCard>
  );
}
