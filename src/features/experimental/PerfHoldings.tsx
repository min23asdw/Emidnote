import { useTranslation } from 'react-i18next';
import type { PerfAnalytics } from '@/domain/perfAnalytics';
import type { ChartProps } from './PerfCharts';
import { CapitalBulletCard } from '@/features/dashboard/charts/CapitalBullet';

/** What went into each ticker against what came back plus what is still held (the gain chart is in GainByTicker). */

/** Per ticker: THB bought, against THB the sales brought in plus what is still held is worth now (market prices). */
export function CapitalChart({ a, theme, locale, phone }: ChartProps & { a: PerfAnalytics }) {
  const { t } = useTranslation();
  return (
    <CapitalBulletCard
      all={a.capital}
      id="exp-capital"
      title={t('exp.capital.title')}
      info={t('exp.capital.info')}
      testId="chart-exp-capital"
      theme={theme}
      locale={locale}
      phone={phone}
    />
  );
}
