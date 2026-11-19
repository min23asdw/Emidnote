import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { ChartCard } from '../ChartCard';
import { EChart } from '../charts/EChart';
import { axisStyle, chartHeight, pct, shadowTooltip } from '../fmt';
import type { ProfileKey, ProfileMetric } from '../profileModel';
import type { WidgetProps } from './types';

/** The trader's habits: the disposition effect (model `disposition`) and the profile card (model `profile`). */

/** PGR vs PLR side by side: a bias shows as the gains bar standing taller than the losses bar. */
export function DispositionWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  const d = m.disposition;
  const bars = useMemo(
    () => [
      { name: t('dash.disposition.pgr'), value: d.pgr, n: `${d.rg} / ${d.rg + d.pg}`, color: theme.positive },
      { name: t('dash.disposition.plr'), value: d.plr, n: `${d.rl} / ${d.rl + d.pl}`, color: theme.negative },
    ],
    [d, theme, t],
  );
  const option = useMemo(
    () => ({
      tooltip: { ...shadowTooltip(theme) },
      grid: { left: 8, right: 16, top: 24, bottom: 8, containLabel: true },
      xAxis: { type: 'category', data: bars.map((b) => b.name), ...axisStyle(theme) },
      yAxis: {
        type: 'value',
        min: 0,
        max: (v: { max: number }) => Math.min(1, Math.max(0.1, Math.ceil(v.max * 10) / 10)),
        ...axisStyle(theme),
        axisLabel: { color: theme.muted, formatter: (v: number) => pct(v, locale, 0) },
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 64,
          data: bars.map((b, i) => ({
            value: b.value,
            itemStyle: {
              color: b.color,
              ...(i
                ? {
                    decal: {
                      symbol: 'rect',
                      dashArrayX: [1, 0],
                      dashArrayY: [2, 4],
                      rotation: Math.PI / 4,
                      color: theme.card,
                    },
                  }
                : {}),
            },
          })),
          label: {
            show: true,
            position: 'top',
            color: theme.fg,
            formatter: (p: { value: number | null; dataIndex: number }) =>
              `${pct(p.value ?? null, locale)} (${bars[p.dataIndex]!.n})`,
          },
        },
      ],
    }),
    [bars, theme, locale],
  );
  const gap = d.pgr !== null && d.plr !== null ? d.pgr - d.plr : null;
  const verdict =
    gap === null
      ? ''
      : gap > 0.05
        ? t('dash.disposition.bias')
        : gap < -0.05
          ? t('dash.disposition.reverse')
          : t('dash.disposition.neutral');
  return (
    <ChartCard
      id="disposition"
      title={t('dash.disposition.title')}
      info={t('dash.disposition.info')}
      empty={d.pgr === null && d.plr === null ? t('dash.empty.noSells') : null}
      className="col-span-full lg:col-span-6"
      table={() => ({
        columns: [t('dash.col.name'), t('dash.disposition.realized'), t('dash.disposition.paper'), '%'],
        rows: [
          [bars[0]!.name, d.rg, d.pg, pct(d.pgr, locale)],
          [bars[1]!.name, d.rl, d.pl, pct(d.plr, locale)],
        ],
      })}
    >
      {(ref) => (
        <>
          <p className="mb-1 text-xs text-muted-foreground" data-testid="disposition-note">
            {t('dash.disposition.n', { days: d.days })}
            {verdict && ` · ${verdict}`}
          </p>
          <EChart
            ref={ref}
            option={option}
            height={chartHeight(phone, 240)}
            label={t('dash.disposition.title')}
            theme={theme}
            testId="chart-disposition"
          />
        </>
      )}
    </ChartCard>
  );
}

const norm = (x: ProfileMetric, v: number) => Math.min(1, Math.max(0, (v - x.min) / (x.max - x.min)));

function formatValue(key: ProfileKey, v: number | null, locale: WidgetProps['locale'], t: TFunction) {
  if (v === null) return '–';
  if (key === 'winRate') return pct(v, locale, 0);
  if (key === 'disposition') return `${v >= 0 ? '+' : ''}${(v * 100).toFixed(0)} pp`;
  if (key === 'turnover') return `${v.toFixed(2)}×`;
  if (key === 'hold') return t('dash.profile.days', { n: Math.round(v) });
  return v.toFixed(key === 'effN' ? 1 : 0);
}

/** Bullet bars: each score on its own scale, with the low / typical / high bands behind it (not a radar). */
export function ProfileWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  const p = m.profile;
  const metrics = p.metrics;
  const option = useMemo(() => {
    const names = metrics.map((x) => t(`dash.profile.metric.${x.key}`));
    const band = (seg: 0 | 1 | 2) =>
      metrics.map((x) => {
        const a = seg === 0 ? x.min : x.bands[seg - 1]!;
        const b = seg === 2 ? x.max : x.bands[seg]!;
        return norm(x, b) - norm(x, a);
      });
    const bandSeries = (['low', 'mid', 'high'] as const).map((k, i) => ({
      name: t(`dash.profile.band.${k}`),
      type: 'bar',
      stack: 'band',
      silent: true,
      barWidth: 18,
      data: band(i as 0 | 1 | 2),
      itemStyle: { color: theme.muted, opacity: [0.15, 0.32, 0.15][i] },
    }));
    return {
      tooltip: {
        ...shadowTooltip(theme),
        formatter: (ps: { dataIndex: number }[]) => {
          const x = metrics[ps[0]?.dataIndex ?? 0]!;
          return `${names[ps[0]?.dataIndex ?? 0]}: <b>${formatValue(x.key, x.value, locale, t)}</b><br/>${t('dash.profile.typical')}: ${formatValue(x.key, x.bands[0], locale, t)} – ${formatValue(x.key, x.bands[1], locale, t)}`;
        },
      },
      grid: { left: 8, right: phone ? 56 : 80, top: 8, bottom: 8, containLabel: true },
      xAxis: { type: 'value', min: 0, max: 1, show: false },
      // The value bar sits on a hidden twin axis: bars on one axis are laid out side by side by width, so a 6 px bar
      // overlapped onto the 18 px band (barGap −100%) would be off-centre. Each axis centres its own bars.
      yAxis: [
        { type: 'category', inverse: true, data: names, ...axisStyle(theme) },
        { type: 'category', inverse: true, data: names, show: false },
      ],
      series: [
        ...bandSeries,
        {
          name: t('dash.profile.value'),
          type: 'bar',
          yAxisIndex: 1,
          barWidth: 6,
          z: 3,
          data: metrics.map((x) => (x.value === null ? null : norm(x, x.value))),
          itemStyle: { color: theme.fg },
          label: {
            show: true,
            position: 'right',
            color: theme.fg,
            fontSize: 11,
            distance: 8,
            formatter: (q: { dataIndex: number }) =>
              formatValue(metrics[q.dataIndex]!.key, metrics[q.dataIndex]!.value, locale, t),
          },
        },
      ],
    };
  }, [metrics, theme, locale, phone, t]);
  const known = metrics.filter((x) => x.value !== null).length;
  return (
    <ChartCard
      id="profile"
      title={t('dash.profile.title')}
      info={t('dash.profile.info')}
      empty={known === 0 ? t('dash.empty.noTrades') : null}
      className="col-span-full lg:col-span-6"
      table={() => ({
        columns: [t('dash.col.name'), t('dash.profile.value'), t('dash.profile.typical')],
        rows: metrics.map((x) => [
          t(`dash.profile.metric.${x.key}`),
          formatValue(x.key, x.value, locale, t),
          `${formatValue(x.key, x.bands[0], locale, t)} – ${formatValue(x.key, x.bands[1], locale, t)}`,
        ]),
      })}
    >
      {(ref) => (
        <>
          {p.tags.length > 0 && (
            <ul className="mb-2 flex flex-wrap gap-1" data-testid="profile-tags">
              {p.tags.map((tag) => (
                <li key={tag} className="rounded-full border border-border px-2 py-0.5 text-xs">
                  {t(`dash.profile.tag.${tag}`)}
                </li>
              ))}
            </ul>
          )}
          <EChart
            ref={ref}
            option={option}
            height={Math.max(chartHeight(phone, 260), metrics.length * 36 + 24)}
            label={t('dash.profile.title')}
            theme={theme}
            testId="chart-profile"
          />
        </>
      )}
    </ChartCard>
  );
}
