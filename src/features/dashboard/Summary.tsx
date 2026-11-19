import { useTranslation } from 'react-i18next';
import { Lightbulb } from 'lucide-react';
import { monthLabel, pct } from './fmt';
import { maskCount } from '@/lib/maskState';
import type { DashboardModel } from './model';
import type { Insight } from './insights';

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
