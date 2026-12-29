import { Link } from 'react-router';
import { Info } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import type { PnlModel } from './pnlModel';
import type { TFunction } from 'i18next';
import type { Locale } from './fmt';
import { dayLabel } from './fmt';

/**
 * Where the held positions' prices came from, and how old they are (spec §5.3): shown next to every chart that values
 * what is held, so a figure that differs from the broker app explains itself.
 */
export function priceSourceText(p: PnlModel['prices'], locale: Locale, t: TFunction) {
  if (p.market + p.statement === 0) return t('dash.price.lastTradeOnly');
  const parts: string[] = [];
  if (p.marketAsOf)
    parts.push(
      t(p.simulated ? 'dash.price.sample' : 'dash.price.market', { date: dayLabel(p.marketAsOf, locale), n: p.market }),
    );
  if (p.statementAsOf)
    parts.push(t('dash.price.statement', { date: dayLabel(p.statementAsOf, locale), n: p.statement }));
  if (p.lastTrade > 0) parts.push(t('dash.price.lastTrade', { n: p.lastTrade }));
  return parts.join(' · ');
}

type Source = 'market' | 'statement' | 'lastTrade';

/**
 * The same in a few words for tight spots: the source most held positions use, with its date. The full sentence (priceSourceText) goes in the tooltip.
 */
export function priceSourceShort(p: PnlModel['prices'], locale: Locale, t: TFunction): string | null {
  const counts: [Source, number][] = [
    ['market', p.market],
    ['statement', p.statement],
    ['lastTrade', p.lastTrade],
  ];
  const [main, n] = counts.reduce((a, c) => (c[1] > a[1] ? c : a));
  if (n === 0) return null;
  const asOf = main === 'market' ? p.marketAsOf : main === 'statement' ? p.statementAsOf : null;
  const key = main === 'market' && p.simulated ? 'sample' : main;
  return t(`dash.price.short.${key}`, { date: asOf ? dayLabel(asOf, locale) : '' });
}

/** Small yellow pill after a heading, e.g. "API 19 พ.ย. 69"; the full source is the tooltip. */
export function PriceNote({ prices, locale, testId }: { prices: PnlModel['prices']; locale: Locale; testId: string }) {
  const { t } = useTranslation();
  const short = priceSourceShort(prices, locale, t);
  if (!short) return null;
  return (
    <span
      className="rounded-full bg-warn/20 px-2 py-0.5 text-xs text-foreground"
      title={priceSourceText(prices, locale, t)}
      data-testid={testId}
    >
      {short}
    </span>
  );
}

export function PriceBadge({
  prices,
  locale,
  testId = 'pnl-price-source',
}: {
  prices: PnlModel['prices'];
  locale: Locale;
  testId?: string;
}) {
  const { t } = useTranslation();
  if (prices.market + prices.statement + prices.lastTrade === 0) return null;
  return (
    <Badge tone={prices.lastTrade > 0 ? 'warn' : 'neutral'} data-testid={testId}>
      {priceSourceText(prices, locale, t)}
    </Badge>
  );
}

/**
 * Under the page title when no API price is in use: the held positions are valued at the price in the documents (or the
 * last own trade), so the unrealized figures can differ from the broker app. Realized gains and tax are not affected.
 */
export function PriceNotice({ prices, locale }: { prices: PnlModel['prices']; locale: Locale }) {
  const { t } = useTranslation();
  const short = priceSourceShort(prices, locale, t);
  if (prices.market > 0 || !short) return null;
  return (
    <aside
      className="flex gap-2 rounded-card border border-warn/40 bg-warn/10 p-3 text-sm"
      role="note"
      data-testid="price-notice"
    >
      <Info className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
      <p>
        <span className="font-semibold">{short}</span>
        <span className="text-muted-foreground"> · {t('dash.priceNotice.body')} </span>
        <Link to="/experimental" className="font-medium underline" data-testid="price-notice-link">
          {t('dash.priceNotice.link')}
        </Link>
      </p>
    </aside>
  );
}
