import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { Globe } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { usePrefs } from '@/app/prefs';
import { getRealDb } from '@/db/dexie';
import { fileDate } from '@/export/download';
import { useMediaQuery } from '@/lib/useMediaQuery';
import { useChartTheme } from '@/features/dashboard/charts/theme';
import { readColorStore } from '@/features/colors/colorStore';
import { resolveColors } from '@/features/colors/tickerColors';
import { TWELVE_DATA_ORIGIN } from './twelveData';
import { usePerfLedger } from './usePerformance';
import { cancelPerfJob, markPerfSeen, perfJobStatus, startPerfJob, usePerfJob } from './perfJob';
import { FetchStage } from './FetchStage';
import { PriceSourceCard } from './PriceSourceCard';
import { EquityChart, StackChart, TwrChart } from './PerfCharts';
import { ChaseChart, CorrelationChart, RiskReturnChart } from './PerfRisk';
import { ConcentrationChart, FxSplitChart, MonthlyGridChart } from './PerfMore';
import {
  BetaChart,
  ContributionChart,
  DrawdownChart,
  HindsightChart,
  RiskStrip,
  TickerPathChart,
  TimingChart,
  YearlyChart,
} from './PerfInsights';

const NO_COLORS: Record<string, string> = {};

/**
 * Experimental network use: the only page that talks to a server, and only after the user enters their own Twelve
 * Data key and presses the button. It sends ticker symbols and a start date (never units, amounts or documents) to
 * fetch weekly closes, then draws performance against QQQ, SPY and gold. On arrival it draws from the prices already
 * stored on the device, without any request; the button then only fetches the newer weeks.
 */
export function ExperimentalPage() {
  const { t } = useTranslation();
  const locale = usePrefs((s) => s.locale);
  usePrefs((s) => s.mask);
  const theme = useChartTheme();
  const phone = useMediaQuery('(max-width: 767px)');
  const [today] = useState(fileDate);
  const { ledger, failed } = usePerfLedger();
  // The fetch is an app-wide job: it carries on while the user is on other pages.
  const status = usePerfJob();
  useEffect(() => {
    if (status.kind === 'ready') markPerfSeen();
  }, [status]);
  // Draw from stored prices as soon as the trades are known (and again when they change): no network involved.
  useEffect(() => {
    if (ledger?.trades.length && perfJobStatus().kind !== 'loading') {
      void startPerfJob(ledger, '', today, { storedOnly: true });
    }
  }, [ledger, today]);
  // Every series is stored as it arrives: a cancelled update falls back to the charts drawn from the store (user
  // feedback: cancelling looked like it threw away everything fetched before).
  const cancel = () => {
    cancelPerfJob();
    if (ledger?.trades.length) void startPerfJob(ledger, '', today, { storedOnly: true });
  };
  const colors = useLiveQuery(async () => resolveColors(await readColorStore(getRealDb()))) ?? NO_COLORS;
  const loading = status.kind === 'loading';
  const chart = status.kind === 'ready' && status.result ? { r: status.result, theme, locale, phone, colors } : null;

  return (
    <div className="space-y-4" data-mask-text>
      <h1 className="text-2xl font-semibold">{t('exp.title')}</h1>
      <div className="flex gap-3 rounded-card bg-warn/15 p-4 text-sm" role="note" data-testid="exp-network-note">
        <Globe className="mt-0.5 size-5 shrink-0" aria-hidden />
        {/* The full disclosure is long on a phone: folded there (title stays visible), open on wider screens. */}
        <details className="group min-w-0 space-y-1" open={!phone}>
          <summary className="cursor-pointer list-none font-medium [&::-webkit-details-marker]:hidden">
            {t('exp.note.title')}
            <span className="ms-1 text-xs font-normal text-muted-foreground underline group-open:hidden md:hidden">
              {t('exp.note.more')}
            </span>
          </summary>
          <p>{t('exp.note.body', { host: new URL(TWELVE_DATA_ORIGIN).host })}</p>
        </details>
      </div>

      {loading && <FetchStage status={status} onCancel={cancel} />}

      <PriceSourceCard status={status} ledger={ledger} failed={failed} today={today} locale={locale} />

      {ledger && ledger.trades.length === 0 && (
        <Card className="text-center text-muted-foreground">{t('exp.noTrades')}</Card>
      )}

      {chart && status.kind === 'ready' && (
        <>
          {chart.r.ownPriceOnly.length > 0 && (
            // Folded: with many tickers unpriced the list was a wall of text above the charts on a phone.
            <details className="text-sm text-muted-foreground" data-testid="exp-own-price">
              <summary className="cursor-pointer">
                {t('exp.ownPriceSummary', { count: chart.r.ownPriceOnly.length })}
              </summary>
              <p className="mt-1">{t('exp.ownPrice', { symbols: chart.r.ownPriceOnly.join(', ') })}</p>
            </details>
          )}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {status.analytics && <RiskStrip a={status.analytics} {...chart} />}
            <TwrChart {...chart} />
            <EquityChart {...chart} />
            <StackChart {...chart} />
            {status.analytics && (
              <>
                <MonthlyGridChart a={status.analytics} {...chart} />
                <YearlyChart a={status.analytics} {...chart} />
                <FxSplitChart a={status.analytics} {...chart} />
                <BetaChart a={status.analytics} {...chart} />
                <ConcentrationChart a={status.analytics} {...chart} />
                <DrawdownChart a={status.analytics} {...chart} />
                <TickerPathChart a={status.analytics} {...chart} />
                <ContributionChart a={status.analytics} {...chart} />
                <HindsightChart a={status.analytics} {...chart} />
                <TimingChart a={status.analytics} {...chart} />
                <CorrelationChart a={status.analytics} {...chart} />
                <ChaseChart a={status.analytics} {...chart} />
                <RiskReturnChart a={status.analytics} {...chart} />
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
