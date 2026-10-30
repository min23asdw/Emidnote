import { useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { ChartCard } from '../ChartCard';
import { EChart } from '../charts/EChart';
import { chartHeight, money, pct, tooltipStyle } from '../fmt';
import { maskCount } from '@/lib/maskState';
import { SANKEY_HELD, SANKEY_IN, SANKEY_SOLD } from '../model';
import { colorOf, type WidgetProps } from './types';
import { sectorColor } from '@/features/colors/tickerColors';

/** #5 Concentration treemap by cost basis (THB), with HHI, Effective N and Top-1/3/5. */
export function TreemapWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  const c = m.concentration;
  const option = useMemo(
    () => ({
      tooltip: {
        ...tooltipStyle(theme),
        formatter: (p: { name: string; value: number; data: { weight: number } }) =>
          `${p.name}<br/>฿${money(p.value, locale)} · ${pct(p.data.weight, locale)}`,
      },
      series: [
        {
          type: 'treemap',
          roam: false,
          nodeClick: false,
          breadcrumb: { show: false },
          // Pinned to the canvas edges: width/height 100% with the default centring drew the map offset down and
          // to the right, cutting off the last column on a phone.
          left: 0,
          top: 0,
          right: 0,
          bottom: 0,
          label: { color: '#fff', fontSize: 12, formatter: '{b}' },
          itemStyle: { borderColor: theme.card, borderWidth: 2, gapWidth: 2 },
          data: (c?.weights ?? []).map((w) => ({
            name: w.symbol,
            value: Number(w.costBasisTHB),
            weight: w.weight,
            itemStyle: { color: colorOf(m.colors, theme, w.symbol) },
          })),
        },
      ],
    }),
    [c, theme, locale, m.colors],
  );
  const levelTone = c?.level === 'CONCENTRATED' ? 'negative' : c?.level === 'MODERATE' ? 'warn' : 'positive';
  return (
    <ChartCard
      id="treemap"
      title={t('dash.treemap.title')}
      info={t('dash.treemap.info')}
      empty={!c ? t('dash.empty.noHoldings') : null}
      className="col-span-full"
      extra={
        c && (
          <span className="flex flex-wrap gap-1" data-testid="concentration-badges">
            <Badge tone={levelTone}>
              HHI {Math.round(c.hhi).toLocaleString()} · {t(`dash.treemap.level.${c.level}`)}
            </Badge>
            <Badge>N≈{maskCount(c.effectiveN.toFixed(1))}</Badge>
            <Badge>
              Top1 {pct(c.top1, locale, 0)} · Top3 {pct(c.top3, locale, 0)} · Top5 {pct(c.top5, locale, 0)}
            </Badge>
          </span>
        )
      }
      table={() => ({
        columns: [t('dash.col.symbol'), t('dash.col.costTHB'), t('dash.col.weight')],
        rows: (c?.weights ?? []).map((w) => [w.symbol, money(Number(w.costBasisTHB), locale), pct(w.weight, locale)]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={chartHeight(phone, 300)}
          label={t('dash.treemap.title')}
          theme={theme}
          testId="chart-treemap"
        />
      )}
    </ChartCard>
  );
}

/** #13 Money flow (cost basis, THB): invested → each ticker → sold / still held. */
export function SankeyWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  const label = useCallback(
    (n: string) =>
      n === SANKEY_IN
        ? t('dash.sankey.in')
        : n === SANKEY_SOLD
          ? t('dash.sankey.sold')
          : n === SANKEY_HELD
            ? t('dash.sankey.held')
            : n,
    [t],
  );
  const option = useMemo(
    () => ({
      tooltip: {
        ...tooltipStyle(theme),
        formatter: (p: { name: string; value: number }) => `${p.name}: ฿${money(p.value, locale)}`,
      },
      series: [
        {
          type: 'sankey',
          left: 8,
          right: phone ? 70 : 110,
          top: 8,
          bottom: 8,
          nodeGap: 6,
          emphasis: { focus: 'adjacency' },
          label: { color: theme.fg, fontSize: 11, formatter: (p: { name: string }) => label(p.name) },
          // Dozens of small holdings stacked their names into an unreadable pile; those keep their tooltip only.
          labelLayout: { hideOverlap: true },
          lineStyle: { color: 'gradient', opacity: 0.35 },
          data: m.sankey.nodes.map((n) => ({
            name: n.name,
            ...(n.name === SANKEY_SOLD ? { itemStyle: { color: theme.accent } } : {}),
            ...(n.name === SANKEY_HELD ? { itemStyle: { color: theme.primary } } : {}),
            ...(n.name === SANKEY_IN ? { itemStyle: { color: theme.muted } } : {}),
            ...(n.name !== SANKEY_IN && n.name !== SANKEY_SOLD && n.name !== SANKEY_HELD
              ? { itemStyle: { color: colorOf(m.colors, theme, n.name) } }
              : {}),
          })),
          links: m.sankey.links,
        },
      ],
    }),
    [m.sankey, theme, locale, phone, label, m.colors],
  );
  const tickers = m.sankey.nodes.length - 3;
  return (
    <ChartCard
      id="sankey"
      title={t('dash.sankey.title')}
      info={t('dash.sankey.info')}
      empty={m.sankey.links.length === 0 ? t('dash.empty.noHoldings') : null}
      className="col-span-full"
      table={() => ({
        columns: [t('dash.sankey.from'), t('dash.sankey.to'), t('dash.col.costTHB')],
        rows: m.sankey.links.map((l) => [label(l.source), label(l.target), money(l.value, locale)]),
      })}
    >
      {(ref) => (
        <>
          <EChart
            ref={ref}
            option={option}
            height={Math.max(chartHeight(phone, 320), Math.min(900, tickers * 22))}
            label={t('dash.sankey.title')}
            theme={theme}
            testId="chart-sankey"
          />
          <p className="mt-2 text-xs text-muted-foreground">{t('dash.sankey.note')}</p>
        </>
      )}
    </ChartCard>
  );
}

/** #11 Where the money went: by exchange and by sector (bundled ticker → sector table). */
export function BreakdownWidget({ m, theme, locale, phone }: WidgetProps) {
  const { t } = useTranslation();
  const sectorName = useCallback((s: string) => t(`dash.sector.${s}`), [t]);
  const option = useMemo(() => {
    // Side by side in a half-width card; one above the other on a phone, where side by side left no room for labels.
    const at = (i: 0 | 1): [string, string] => (phone ? ['50%', i ? '76%' : '28%'] : [i ? '75%' : '25%', '55%']);
    const pie = (data: { name: string; value: number }[], center: [string, string]) => ({
      type: 'pie',
      radius: phone ? ['22%', '34%'] : ['36%', '56%'],
      center,
      itemStyle: { borderColor: theme.card, borderWidth: 2 },
      label: { color: theme.fg, fontSize: 11, formatter: '{b}\n{d}%', width: 80, overflow: 'truncate' },
      labelLine: { length: 6, length2: 6 },
      // Slices under ~4% keep their tooltip but get no label; the rest are nudged apart, never drawn on each other.
      minShowLabelAngle: 14,
      avoidLabelOverlap: true,
      labelLayout: { hideOverlap: true, moveOverlap: 'shiftY' },
      data,
    });
    return {
      tooltip: {
        ...tooltipStyle(theme),
        formatter: (p: { name: string; value: number; percent: number }) =>
          `${p.name}: ${money(p.value, locale)} (${p.percent}%)`,
      },
      title: [
        {
          text: t('dash.breakdown.exchange'),
          left: at(0)[0],
          top: phone ? '2%' : 0,
          textAlign: 'center',
          textStyle: { color: theme.muted, fontSize: 12, fontWeight: 500 },
        },
        {
          text: t('dash.breakdown.sector'),
          left: at(1)[0],
          top: phone ? '50%' : 0,
          textAlign: 'center',
          textStyle: { color: theme.muted, fontSize: 12, fontWeight: 500 },
        },
      ],
      series: [
        pie(m.exchanges, at(0)),
        pie(
          m.sectors.map((s) => ({
            name: sectorName(s.name),
            value: s.value,
            itemStyle: { color: sectorColor(s.name) },
          })),
          at(1),
        ),
      ],
    };
  }, [m.exchanges, m.sectors, theme, locale, phone, t, sectorName]);
  return (
    <ChartCard
      id="breakdown"
      title={t('dash.breakdown.title', { ccy: m.currency })}
      info={t('dash.breakdown.info')}
      empty={m.exchanges.length === 0 ? t('dash.empty.noBuys') : null}
      className="col-span-full lg:col-span-6"
      table={() => ({
        columns: [t('dash.breakdown.group'), t('dash.col.name'), t('dash.col.amount', { ccy: m.currency })],
        rows: [
          ...m.exchanges.map((x) => [t('dash.breakdown.exchange'), x.name, money(x.value, locale)]),
          ...m.sectors.map((x) => [t('dash.breakdown.sector'), sectorName(x.name), money(x.value, locale)]),
        ],
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={phone ? 480 : 300}
          label={t('dash.breakdown.title', { ccy: m.currency })}
          theme={theme}
          testId="chart-breakdown"
        />
      )}
    </ChartCard>
  );
}

const SPARK_W = 240;
const SPARK_H = 36;
const ROWS = 12;

/** One ticker's own buy prices (dots sized by amount) against its average cost line. */
function Sparkline({
  row,
  color,
  theme,
}: {
  row: WidgetProps['m']['timeline'][number];
  color: string;
  theme: WidgetProps['theme'];
}) {
  const [x0, x1] = [row.buys[0]![0], row.buys.at(-1)![0]];
  const t0 = Date.parse(x0);
  const span = Math.max(1, Date.parse(x1) - t0);
  const ys = [...row.buys.map((b) => b[1]), ...row.avg.map((a) => a[1])];
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);
  const x = (d: string) => 4 + ((Date.parse(d) - t0) / span) * (SPARK_W - 8);
  const y = (v: number) => (hi === lo ? SPARK_H / 2 : 4 + (1 - (v - lo) / (hi - lo)) * (SPARK_H - 8));
  const maxAmt = Math.max(...row.buys.map((b) => b[2]));
  return (
    <svg viewBox={`0 0 ${SPARK_W} ${SPARK_H}`} className="h-9 w-full" preserveAspectRatio="none" aria-hidden>
      <polyline
        fill="none"
        stroke={theme.muted}
        strokeWidth={1.5}
        vectorEffect="non-scaling-stroke"
        points={row.avg
          .filter(([d]) => d >= x0)
          .map(([d, v]) => `${x(d)},${y(v)}`)
          .join(' ')}
      />
      {row.buys.map(([d, p, a], i) => (
        <circle key={i} cx={x(d)} cy={y(p)} r={1.5 + 2.5 * Math.sqrt(a / maxAmt)} fill={color} fillOpacity={0.8} />
      ))}
    </svg>
  );
}

/** #4 Ticker timeline: every buy on the time axis vs the running average cost, one row per ticker. */
export function TimelineWidget({ m, theme, locale }: WidgetProps) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const rows = all ? m.timeline : m.timeline.slice(0, ROWS);
  return (
    <ChartCard
      id="timeline"
      title={t('dash.timeline.title')}
      info={t('dash.timeline.info')}
      empty={m.timeline.length === 0 ? t('dash.empty.noBuys') : null}
      className="col-span-full lg:col-span-4"
      table={() => ({
        columns: [
          t('dash.col.symbol'),
          t('dash.col.buys'),
          t('dash.col.amount', { ccy: m.currency }),
          t('dash.timeline.lastAvg'),
        ],
        rows: m.timeline.map((r) => [
          r.symbol,
          maskCount(r.buys.length),
          money(r.invested, locale),
          r.avg.at(-1) ? money(r.avg.at(-1)![1], locale, 4) : '–',
        ]),
      })}
    >
      {() => (
        <div>
          <ul className="divide-y" data-testid="timeline-rows">
            {rows.map((r) => (
              <li key={r.symbol}>
                <Link
                  to={`/transactions?q=${encodeURIComponent(r.symbol)}`}
                  className="grid grid-cols-[4.5rem_1fr_auto] items-center gap-2 py-1 hover:bg-muted/50"
                  title={t('dash.timeline.open', { symbol: r.symbol })}
                >
                  <span className="truncate text-sm font-medium">{r.symbol}</span>
                  <Sparkline row={r} color={colorOf(m.colors, theme, r.symbol)} theme={theme} />
                  <span className="num text-xs text-muted-foreground">{maskCount(r.buys.length)}×</span>
                </Link>
              </li>
            ))}
          </ul>
          <p className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>{t('dash.timeline.legend')}</span>
            {m.timeline.length > ROWS && (
              <button type="button" className="font-medium text-primary underline" onClick={() => setAll((v) => !v)}>
                {all ? t('dash.timeline.fewer') : t('dash.timeline.all', { count: m.timeline.length })}
              </button>
            )}
          </p>
        </div>
      )}
    </ChartCard>
  );
}
