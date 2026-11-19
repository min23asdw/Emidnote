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
  if (p.marketAsOf) parts.push(t('dash.price.market', { date: dayLabel(p.marketAsOf, locale), n: p.market }));
  if (p.statementAsOf)
    parts.push(t('dash.price.statement', { date: dayLabel(p.statementAsOf, locale), n: p.statement }));
  if (p.lastTrade > 0) parts.push(t('dash.price.lastTrade', { n: p.lastTrade }));
  return parts.join(' · ');
}

export function PriceBadge({ prices, locale }: { prices: PnlModel['prices']; locale: Locale }) {
  const { t } = useTranslation();
  if (prices.market + prices.statement + prices.lastTrade === 0) return null;
  return (
    <Badge tone={prices.lastTrade > 0 ? 'warn' : 'neutral'} data-testid="pnl-price-source">
      {priceSourceText(prices, locale, t)}
    </Badge>
  );
}
