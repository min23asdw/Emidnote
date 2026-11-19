import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { ChartCard } from '../ChartCard';
import { EChart } from '../charts/EChart';
import type { ChartTheme } from '../charts/theme';
import { DECAL, decalStyle } from '../charts/decals';
import { axisLabelFmt, axisStyle, chartHeight, compact, currencySymbol, money, shadowTooltip } from '../fmt';
import type { WidgetProps } from './types';

/** #1 From money put in to what is held now (model `bridge`; see wealthModel.ts). */

type Bridge = NonNullable<WidgetProps['m']['bridge']>;
type Locale = WidgetProps['locale'];

/** A step's change with an explicit sign ("+1.2K", "−300"); subtotals are levels, printed without one. */
export function signedCompact(v: number, total: boolean, locale: Locale): string {
  if (total) return compact(v, locale);
  const sign = v > 0 ? '+' : v < 0 ? '−' : '';
  return `${sign}${compact(Math.abs(v), locale)}`;
}

interface Layout {
  base: number[];
  size: number[];
  /** Running total after each step: where the connector to the next step is drawn. */
  level: number[];
}

/** Floating bars: an invisible base plus the visible step; subtotals stand on zero. */
export function waterfallLayout(steps: Bridge['steps']): Layout {
  let run = 0;
  const base: number[] = [];
  const size: number[] = [];
  const level: number[] = [];
  for (const s of steps) {
    const next = s.total ? s.value : run + s.value;
    base.push(s.total ? Math.min(0, s.value) : Math.min(run, next));
    size.push(Math.abs(s.value));
    run = next;
    level.push(run);
  }
  return { base, size, level };
}

function stepStyle(s: Bridge['steps'][number], theme: ChartTheme) {
  // Neutral colours, not the P&L tokens: buying and selling move money, they are not profit or loss.
  if (s.total) return { color: theme.muted };
  if (s.value >= 0) return { color: theme.primary };
  return { color: theme.accent, ...decalStyle(DECAL.diagUp, theme) };
}

function bridgeOption(b: Bridge, theme: ChartTheme, locale: Locale, phone: boolean, sym: string, t: TFunction) {
  const { base, size, level } = waterfallLayout(b.steps);
  const names = b.steps.map((s) => t(`dash.bridge.${s.key}`));
  // On a phone the steps run top to bottom, so the category names need neither rotation nor wrapping.
  const horizontal = phone;
  const category = {
    type: 'category',
    data: names,
    ...axisStyle(theme),
    ...(horizontal ? { inverse: true } : {}),
    axisLabel: {
      ...axisStyle(theme).axisLabel,
      interval: 0,
      // No width wrap: Thai has no spaces, so ECharts would break inside a word.
    },
  };
  const value = {
    type: 'value',
    ...axisStyle(theme),
    axisLabel: axisLabelFmt(theme, (v: number) => compact(v, locale)),
  };
  const radius = horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0];
  const at = (i: number, v: number) => (horizontal ? [v, i] : [i, v]);
  const connectors = level.slice(0, -1).map((v, i) => [{ coord: at(i, v) }, { coord: at(i + 1, v) }]);
  return {
    tooltip: {
      ...shadowTooltip(theme),
      formatter: (ps: { dataIndex: number }[]) => {
        const i = ps.find((p) => p.dataIndex !== undefined)?.dataIndex ?? 0;
        const s = b.steps[i]!;
        const v = s.total ? money(s.value, locale) : `${s.value >= 0 ? '+' : '−'}${money(Math.abs(s.value), locale)}`;
        return `${names[i]}: ${sym}${v}`;
      },
    },
    grid: { left: 8, right: horizontal ? 48 : 8, top: 20, bottom: 8, containLabel: true },
    xAxis: horizontal ? value : category,
    yAxis: horizontal ? category : value,
    series: [
      {
        type: 'bar',
        stack: 'w',
        // 'all': a negative running total must still lift the visible bar from its base (default 'samesign' splits them).
        stackStrategy: 'all',
        data: base,
        itemStyle: { color: 'transparent' },
        emphasis: { disabled: true },
        silent: true,
      },
      {
        type: 'bar',
        stack: 'w',
        stackStrategy: 'all',
        barMaxWidth: 48,
        data: size.map((v, i) => ({
          value: v,
          itemStyle: { ...stepStyle(b.steps[i]!, theme), borderRadius: radius },
        })),
        label: {
          show: true,
          position: horizontal ? 'right' : 'top',
          color: theme.fg,
          fontSize: 10,
          formatter: (p: { dataIndex: number }) => {
            const s = b.steps[p.dataIndex]!;
            return signedCompact(s.value, s.total, locale);
          },
        },
        // Thin connectors at each running total, from one step to the next.
        markLine: {
          silent: true,
          symbol: 'none',
          label: { show: false },
          lineStyle: { color: theme.muted, width: 1, type: 'solid', opacity: 0.8 },
          data: connectors,
        },
      },
    ],
  };
}

export function BridgeWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  const sym = currencySymbol(m.currency);
  const b = m.bridge;
  const option = useMemo(
    () => (b ? bridgeOption(b, theme, locale, phone, sym, t) : {}),
    [b, theme, locale, phone, sym, t],
  );
  return (
    <ChartCard
      id="bridge"
      title={t('dash.bridge.title')}
      info={t('dash.bridge.info', { fees: b ? `${sym}${money(b.fees, locale)}` : '–' })}
      empty={b ? null : t('dash.empty.noTrades')}
      className="col-span-full lg:col-span-6"
      table={() => ({
        columns: [t('dash.col.name'), t('dash.col.amount', { ccy: m.currency })],
        rows: (b?.steps ?? []).map((s) => [t(`dash.bridge.${s.key}`), money(s.value, locale)]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={phone ? Math.max(260, (b?.steps.length ?? 0) * 36 + 40) : chartHeight(phone, 320)}
          label={t('dash.bridge.title')}
          theme={theme}
          testId="chart-bridge"
        />
      )}
    </ChartCard>
  );
}
