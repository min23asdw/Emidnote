import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { Globe, TriangleAlert } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { usePrefs } from '@/app/prefs';
import { getRealDb } from '@/db/dexie';
import { fileDate } from '@/export/download';
import { useMediaQuery } from '@/lib/useMediaQuery';
import { useChartTheme } from '@/features/dashboard/charts/theme';
import { readColorStore } from '@/features/colors/colorStore';
import { resolveColors } from '@/features/colors/tickerColors';
import { clearPriceCache, readApiKey, readConsent, TWELVE_DATA_ORIGIN, writeApiKey, writeConsent } from './twelveData';
import { usePerfLedger } from './usePerformance';
import { cancelPerfJob, markPerfSeen, perfJobStatus, startPerfJob, usePerfJob } from './perfJob';
import { FetchStage } from './FetchStage';
import { EquityChart, StackChart, TwrChart } from './PerfCharts';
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
  const [apiKey, setApiKey] = useState(readApiKey);
  const [agreed, setAgreed] = useState(readConsent);
  // Draw from stored prices as soon as the trades are known (and again when they change): no network involved.
  useEffect(() => {
    if (ledger?.trades.length && perfJobStatus().kind !== 'loading') {
      void startPerfJob(ledger, '', today, { storedOnly: true });
    }
  }, [ledger, today]);
  const colors = useLiveQuery(async () => resolveColors(await readColorStore(getRealDb()))) ?? {};
  const symbols = ledger ? new Set(ledger.trades.map((x) => x.symbol)).size : 0;
  const loading = status.kind === 'loading';
  const chart = status.kind === 'ready' && status.result ? { r: status.result, theme, locale, phone, colors } : null;

  return (
    <div className="space-y-4" data-mask-text>
      <h1 className="text-2xl font-semibold">{t('exp.title')}</h1>
      <div className="flex gap-3 rounded-card bg-warn/15 p-4 text-sm" role="note" data-testid="exp-network-note">
        <Globe className="mt-0.5 size-5 shrink-0" aria-hidden />
        <div className="space-y-1">
          <p className="font-medium">{t('exp.note.title')}</p>
          <p>{t('exp.note.body', { host: new URL(TWELVE_DATA_ORIGIN).host })}</p>
        </div>
      </div>

      {loading && <FetchStage status={status} onCancel={cancelPerfJob} />}

      <Card className={loading ? 'hidden' : 'space-y-3'}>
        <label className="block text-sm">
          {t('exp.key.label')}
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            className="mt-1 h-11 w-full rounded-xl border bg-background px-3"
            data-testid="exp-api-key"
          />
        </label>
        <p className="text-xs text-muted-foreground">
          {t('exp.key.help')}{' '}
          <a href="https://twelvedata.com/pricing" target="_blank" rel="noreferrer noopener" className="underline">
            twelvedata.com
          </a>
        </p>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={agreed}
            onChange={(e) => {
              setAgreed(e.target.checked);
              writeConsent(e.target.checked);
            }}
            data-testid="exp-consent"
          />
          {t('exp.consent', { n: symbols + 4 })}
        </label>
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={!agreed || !apiKey.trim() || loading || !ledger?.trades.length}
            onClick={() => {
              writeApiKey(apiKey);
              if (ledger) void startPerfJob(ledger, apiKey.trim(), today);
            }}
            data-testid="exp-run"
          >
            {t(status.kind === 'ready' ? 'exp.update' : 'exp.run')}
          </Button>
          <Button variant="ghost" onClick={() => void clearPriceCache()} disabled={loading}>
            {t('exp.clearCache')}
          </Button>
        </div>
        {status.kind === 'ready' && status.fromStore && (
          <p className="text-sm text-muted-foreground" data-testid="exp-from-store">
            {t('exp.fromStore')} {status.stale && t('exp.stale')}
          </p>
        )}
        {(status.kind === 'error' || failed) && (
          <p className="flex items-center gap-2 text-sm text-danger" role="alert" data-testid="exp-error">
            <TriangleAlert className="size-4" aria-hidden />{' '}
            {t(`exp.error.${status.kind === 'error' ? status.error : 'UNKNOWN'}`)}
          </p>
        )}
      </Card>

      {ledger && ledger.trades.length === 0 && (
        <Card className="text-center text-muted-foreground">{t('exp.noTrades')}</Card>
      )}

      {chart && status.kind === 'ready' && (
        <>
          {chart.r.ownPriceOnly.length > 0 && (
            <p className="text-sm text-muted-foreground" data-testid="exp-own-price">
              {t('exp.ownPrice', { symbols: chart.r.ownPriceOnly.join(', ') })}
            </p>
          )}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {status.analytics && <RiskStrip a={status.analytics} {...chart} />}
            <TwrChart {...chart} />
            <EquityChart {...chart} />
            <StackChart {...chart} />
            {status.analytics && (
              <>
                <YearlyChart a={status.analytics} {...chart} />
                <BetaChart a={status.analytics} {...chart} />
                <DrawdownChart a={status.analytics} {...chart} />
                <TickerPathChart a={status.analytics} {...chart} />
                <ContributionChart a={status.analytics} {...chart} />
                <HindsightChart a={status.analytics} {...chart} />
                <TimingChart a={status.analytics} {...chart} />
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
