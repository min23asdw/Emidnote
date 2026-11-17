import { useTranslation } from 'react-i18next';
import { Lightbulb } from 'lucide-react';
import { currencySymbol, money, monthLabel, pct } from './fmt';
import { maskCount } from '@/lib/maskState';
import type { DashboardModel } from './model';
import type { Insight } from './insights';

function Kpi({ label, value, sub, testId }: { label: string; value: string; sub?: string; testId: string }) {
  return (
    <div className="min-w-0 rounded-card border bg-card p-4 shadow-sm">
      <p className="line-clamp-2 text-sm text-muted-foreground">{label}</p>
      <p className="num mt-1 text-xl font-semibold break-words 2xl:text-2xl" data-testid={testId}>
        {value}
      </p>
      {sub && <p className="num mt-0.5 truncate text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}

/** #1 KPI strip (spec §6.2): net invested, buys, tickers, fees and fee %, average FX paid, current streak. */
export function KpiStrip({ m, locale }: { m: DashboardModel; locale: 'th' | 'en' }) {
  const { t } = useTranslation();
  const k = m.kpis;
  const sym = currencySymbol(m.currency);
  const other = currencySymbol(m.currency === 'THB' ? 'USD' : 'THB');
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6" data-testid="kpi-strip">
      <Kpi
        label={t('dash.kpi.invested')}
        value={`${sym}${money(k.invested, locale)}`}
        {...(k.investedOther !== null ? { sub: `${other}${money(k.investedOther, locale)}` } : {})}
        testId="kpi-invested"
      />
      <Kpi label={t('dash.kpi.buys')} value={maskCount(k.buys.toLocaleString())} testId="kpi-buys" />
      <Kpi label={t('dash.kpi.tickers')} value={maskCount(k.tickers.toLocaleString())} testId="kpi-tickers" />
      <Kpi
        label={t('dash.kpi.fees')}
        value={`฿${money(k.feeTHB, locale)}`}
        sub={pct(k.feePct, locale, 2)}
        testId="kpi-fees"
      />
      <Kpi label={t('dash.kpi.fx')} value={k.avgFx === null ? '–' : k.avgFx.toFixed(4)} testId="kpi-fx" />
      <Kpi
        label={t('dash.kpi.streak')}
        value={t('dash.kpi.months', { count: k.streak })}
        sub={t('dash.kpi.streakMax', { count: k.streakMax })}
        testId="kpi-streak"
      />
    </div>
  );
}

function text(i: Insight, t: (k: string, o?: Record<string, unknown>) => string, locale: 'th' | 'en'): string {
  switch (i.key) {
    case 'busyMonth':
      return t('dash.insight.busyMonth', {
        symbol: i.symbol,
        count: maskCount(i.count),
        ratio: maskCount(i.ratio.toFixed(1)),
        month: monthLabel(i.month, locale),
      });
    case 'dipBuyer':
      return t('dash.insight.dipBuyer', { symbol: i.symbol, pct: pct(i.pct, locale, 0), buys: maskCount(i.buys) });
    case 'concentrated':
      return t('dash.insight.concentrated', { symbol: i.symbol, pct: pct(i.pct, locale, 0) });
    case 'streakRecord':
      return t('dash.insight.streakRecord', { count: i.months });
    case 'cheapestFx':
      return t('dash.insight.cheapestFx', {
        month: monthLabel(i.month, locale),
        fx: i.fx.toFixed(2),
        avg: i.avgFx.toFixed(2),
      });
    case 'feeDrop':
      return t('dash.insight.feeDrop', { recent: pct(i.recentPct, locale, 2), earlier: pct(i.earlierPct, locale, 2) });
  }
}

/** #14 Insight cards: rule-based sentences from templates, no AI, no network. */
export function Insights({ m, locale }: { m: DashboardModel; locale: 'th' | 'en' }) {
  const { t } = useTranslation();
  if (m.insights.length === 0) return null;
  return (
    <ul className="grid gap-3 md:grid-cols-2" aria-label={t('dash.insight.title')} data-testid="insights">
      {m.insights.map((i) => (
        <li key={i.key} className="flex gap-3 rounded-card border bg-accent/10 p-3 text-sm">
          <Lightbulb className="mt-0.5 size-4 shrink-0 text-accent-foreground" aria-hidden />
          <span>{text(i, t, locale)}</span>
        </li>
      ))}
    </ul>
  );
}
