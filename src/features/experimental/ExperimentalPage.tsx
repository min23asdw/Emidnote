import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link, useSearchParams } from 'react-router';
import { FileUp, FlaskConical, Globe, X } from 'lucide-react';
import { usePrefs } from '@/app/prefs';
import { getRealDb } from '@/db/dexie';
import { fileDate } from '@/export/download';
import { useMediaQuery } from '@/lib/useMediaQuery';
import { useChartTheme } from '@/features/dashboard/charts/theme';
import { readColorStore } from '@/features/colors/colorStore';
import { resolveColors } from '@/features/colors/tickerColors';
import { readApiKey, readConsent, TWELVE_DATA_ORIGIN } from './twelveData';
import { readMassiveKey } from './massive';
import { autoUpdateHeld, holdAutoUpdate, shouldAutoUpdate } from './autoUpdate';
import { usePerfLedger } from './usePerformance';
import { isOffline } from './fetchGuard';
import { cancelPerfJob, lastDrawn, markPerfSeen, perfJobStatus, startPerfJob, usePerfJob } from './perfJob';
import { FetchStage } from './FetchStage';
import { PriceSourceCard } from './PriceSourceCard';
import { ExperimentalTiles } from './ExperimentalTiles';
import { SampleWatermark } from '@/components/SampleWatermark';
import type { SamplePerf } from './samplePerf';
import { peekSamplePerf } from './samplePerfCache';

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
  // Sample data (made up, never stored): asked for from the Dashboard's sample, or shown before any trade exists.
  const [params, setParams] = useSearchParams();
  const asked = params.get('sample') === '1';
  const noTrades = ledger !== null && ledger.trades.length === 0;
  const sample = asked || noTrades;
  // The fetch is an app-wide job: it carries on while the user is on other pages.
  const status = usePerfJob();
  // Trades but nothing stored to draw (no key yet, or never fetched): the same charts on the sample portfolio, under
  // the key card, so the page looks the same before and after a key (user feedback: a bare key form said nothing).
  const noKey =
    !sample &&
    !!ledger?.trades.length &&
    status.kind !== 'loading' &&
    !(status.kind === 'ready' ? status.result : lastDrawn().result);
  const showSample = sample || noKey;
  const { perf: samplePerf, failed: sampleFailed } = useSamplePerf(showSample, today);
  useEffect(() => {
    if (status.kind === 'ready') markPerfSeen();
  }, [status]);
  // Draw from stored prices as soon as the trades are known (and again when they change): no network involved.
  useEffect(() => {
    if (!sample && ledger?.trades.length && perfJobStatus().kind !== 'loading') {
      void startPerfJob(ledger, '', today, { storedOnly: true });
    }
  }, [ledger, today, sample]);
  // With a Massive key an update is a few grouped requests: start it by itself once the stored prices turn out stale
  // (user feedback: they forget to press it). Once per visit, so cancelling it doesn't start it again.
  const autoRan = useRef(false);
  const maybeAutoUpdate = useCallback(() => {
    const keys = { twelveKey: readApiKey(), massiveKey: readMassiveKey(), consent: readConsent() };
    if (
      sample ||
      autoRan.current ||
      !ledger?.trades.length ||
      isOffline() ||
      !shouldAutoUpdate(perfJobStatus(), keys, autoUpdateHeld())
    )
      return;
    autoRan.current = true;
    void startPerfJob(ledger, keys.twelveKey.trim(), today);
  }, [ledger, today, sample]);
  useEffect(() => {
    if (status.kind === 'ready') maybeAutoUpdate();
  }, [status, maybeAutoUpdate]);
  // Every series is stored as it arrives: a cancelled update falls back to the charts drawn from the store (user
  // feedback: cancelling looked like it threw away everything fetched before).
  const cancel = () => {
    holdAutoUpdate();
    cancelPerfJob();
    if (ledger?.trades.length) void startPerfJob(ledger, '', today, { storedOnly: true });
  };
  const colors = useLiveQuery(async () => resolveColors(await readColorStore(getRealDb()))) ?? NO_COLORS;
  const loading = status.kind === 'loading';
  // Outside a finished run (fetching, cancelled, failed) the charts keep what was last drawn: the live preview while
  // fetching. Analytics stay with the run they came from, recomputed only once every price is in.
  const drawn = status.kind === 'ready' ? null : lastDrawn();
  const shown = showSample
    ? samplePerf?.result && samplePerf.analytics
      ? { result: samplePerf.result, ready: { result: samplePerf.result, analytics: samplePerf.analytics } }
      : { result: samplePerf?.result ?? null, ready: null }
    : status.kind === 'ready'
      ? {
          result: status.result,
          ready: status.result && status.analytics ? { result: status.result, analytics: status.analytics } : null,
        }
      : drawn!;
  const lookColors = showSample ? (samplePerf?.colors ?? NO_COLORS) : colors;
  const shownResult = shown.result;
  const readyResult = shown.ready?.result ?? null;
  const readyAnalytics = shown.ready?.analytics ?? null;
  // Stable between renders that only changed the progress: a new object would redraw every chart on each emission.
  const chart = useMemo(
    () => (shownResult ? { r: shownResult, theme, locale, phone, colors: lookColors } : null),
    [shownResult, theme, locale, phone, lookColors],
  );
  const analytics = useMemo(
    () =>
      readyResult && readyAnalytics
        ? { a: readyAnalytics, chart: { r: readyResult, theme, locale, phone, colors: lookColors } }
        : null,
    [readyResult, readyAnalytics, theme, locale, phone, lookColors],
  );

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

      {sample && <SampleBanner noTrades={noTrades} onExit={() => setParams({})} />}

      {!sample && loading && <FetchStage status={status} onCancel={cancel} />}

      {!sample && (
        <PriceSourceCard
          status={status}
          ledger={ledger}
          failed={failed}
          today={today}
          locale={locale}
          onSettingsSaved={maybeAutoUpdate}
        />
      )}

      {noKey && (
        <p
          className="flex items-center gap-2 rounded-card bg-info/15 p-3 text-sm"
          role="status"
          data-testid="exp-nokey"
        >
          <FlaskConical className="size-4 shrink-0" aria-hidden />
          {t('exp.sample.noKey')}
        </p>
      )}

      {showSample && sampleFailed && (
        <p className="rounded-card bg-danger/15 p-3 text-sm" role="alert" data-testid="exp-sample-failed">
          {t('exp.sample.failed')}
        </p>
      )}
      {showSample && !samplePerf && !sampleFailed && (
        <div className="h-64 animate-pulse rounded-card bg-muted" aria-busy="true" data-testid="exp-sample-loading" />
      )}

      {chart && (
        <>
          {!showSample && !loading && chart.r.ownPriceOnly.length > 0 && (
            // Folded: with many tickers unpriced the list was a wall of text above the charts on a phone.
            <details className="text-sm text-muted-foreground" data-testid="exp-own-price">
              <summary className="cursor-pointer">
                {t('exp.ownPriceSummary', { count: chart.r.ownPriceOnly.length })}
              </summary>
              <p className="mt-1">{t('exp.ownPrice', { symbols: chart.r.ownPriceOnly.join(', ') })}</p>
            </details>
          )}
          {loading && (
            <p className="text-sm text-muted-foreground" role="status" data-testid="exp-preview-note">
              {t(analytics ? 'exp.preview.stale' : 'exp.preview.wait', { done: status.done, total: status.total })}
            </p>
          )}
          <div className="relative">
            {showSample && <SampleWatermark label={t('demo.chip')} />}
            <ExperimentalTiles chart={chart} analytics={analytics} waiting={loading && !analytics} />
          </div>
        </>
      )}
    </div>
  );
}

/** The sample's performance, built off the main bundle once sample mode is on. */
function useSamplePerf(on: boolean, today: string): { perf: SamplePerf | null; failed: boolean } {
  const [state, setState] = useState<{ perf: SamplePerf | null; failed: boolean }>(() => ({
    perf: peekSamplePerf(today),
    failed: false,
  }));
  useEffect(() => {
    if (!on) return;
    let current = true;
    import('./samplePerf')
      .then((m) => m.cachedSamplePerformance(today))
      .then(
        (perf) => {
          if (current) setState({ perf, failed: false });
        },
        () => {
          if (current) setState({ perf: null, failed: true });
        },
      );
    return () => {
      current = false;
    };
  }, [on, today]);
  return on ? state : { perf: null, failed: false };
}

interface SampleBannerProps {
  /** No trades of the user's own yet: lead to Import instead of offering to leave. */
  noTrades: boolean;
  onExit: () => void;
}

function SampleBanner({ noTrades, onExit }: SampleBannerProps) {
  const { t } = useTranslation();
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-2 rounded-card bg-info/15 p-3 text-sm"
      role="status"
      data-testid="exp-sample-banner"
    >
      <span className="flex items-center gap-2">
        <FlaskConical className="size-4 shrink-0" aria-hidden />{' '}
        {t(noTrades ? 'exp.sample.empty' : 'exp.sample.banner')}
      </span>
      {noTrades ? (
        <Link to="/import" className="inline-flex items-center gap-1 font-medium underline">
          <FileUp className="size-4" aria-hidden /> {t('demo.import')}
        </Link>
      ) : (
        <button type="button" className="inline-flex items-center gap-1 font-medium underline" onClick={onExit}>
          <X className="size-4" aria-hidden /> {t('dash.sampleExit')}
        </button>
      )}
    </div>
  );
}
