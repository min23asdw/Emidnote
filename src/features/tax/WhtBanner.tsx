import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '@/db/dexie';
import { dividendsWithoutTreaty } from '@/domain/tax/w8ben';
import type { Dividend } from '@/domain/tax/types';

// Kept free of decimal.js and zod: the Dashboard shows this banner before its first paint.

/**
 * Spec §7.8 as changed in M6: Dime renews the W-8BEN itself, so the only reminder is evidence that it lapsed — a
 * dividend withheld at about 30%. Links to the dividends tab.
 */
export function DashboardWhtBanner() {
  const { t } = useTranslation();
  const count = useLiveQuery(async () => {
    const rows = (await getDb().dividends.toArray()) as Partial<Dividend>[];
    const valid = rows.filter((d): d is Dividend => typeof d.grossUSD === 'string' && typeof d.whtUSD === 'string');
    return dividendsWithoutTreaty(valid).length;
  });
  if (!count) return null;
  return (
    <Link
      to="/tax#step-dividends"
      className="flex items-center justify-between gap-2 rounded-card bg-warn/20 p-3 text-sm font-medium"
      data-testid="wht-banner"
    >
      <span>⚠️ {t('tax.div.thirty', { count })}</span>
      <span className="text-xs underline">{t('tax.div.open')}</span>
    </Link>
  );
}
