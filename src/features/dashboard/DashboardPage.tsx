import { lazy, Suspense, useState, type DragEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Check, Compass, FileUp, FlaskConical, LineChart, ShieldCheck, X } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/cn';
import { useMediaQuery } from '@/lib/useMediaQuery';
import { useAfterIdle } from '@/lib/useAfterIdle';
import { formatDate } from '@/lib/formatDate';
import { fileDate } from '@/export/download';
import { usePrefs } from '@/app/prefs';
import { SplitDialog } from './SplitDialog';
import { MassiveSplitDialog } from './MassiveSplitDialog';
import { MassiveFetchNotice } from './MassiveFetchNotice';
import { useDecideCounts } from '@/features/review/useDecideCount';
import { setPendingFiles } from '@/features/import/pendingFiles';
import type { DashFilters } from './model';
import { useDashboardModel } from './dashboardClient';
import { Filters, type Preset } from './Filters';
import { Insights } from './Summary';
import { KpiStrip } from './KpiSummary';
import { PriceNotice } from './PriceSource';
import { DashboardWhtBanner } from '@/features/tax/WhtBanner';
import { startTour } from '@/features/tour/tourStore';
import { HandIcon } from '@/features/tour/HandIcon';
import { SampleWatermark } from '@/components/SampleWatermark';

const Widgets = lazy(() => import('./Widgets'));

const CHARTS_PLACEHOLDER = <div className="h-96 animate-pulse rounded-card bg-muted" aria-busy="true" />;

const INITIAL: DashFilters = { symbols: [], market: 'OFFSHORE', currency: 'THB' };

/** Ledger facts kept from M1 (and used by tests): files, counted rows, files to review, last trade. */
function LedgerFacts({
  stats,
  locale,
}: {
  stats: { documents: number; counted: number; needsReview: number; lastTrade?: string };
  locale: 'th' | 'en';
}) {
  const { t } = useTranslation();
  const item = (label: string, value: string | number, testId: string) => (
    <span className="whitespace-nowrap">
      {label}{' '}
      <span className="num font-medium text-foreground" data-testid={testId}>
        {value}
      </span>
    </span>
  );
  return (
    <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
      {item(t('dashboard.documents'), stats.documents, 'kpi-documents')}
      {item(t('dashboard.transactions'), stats.counted, 'kpi-counted')}
      {item(t('dashboard.needsReview'), stats.needsReview, 'kpi-review')}
      {item(t('dashboard.lastTrade'), formatDate(stats.lastTrade, locale), 'kpi-last')}
    </p>
  );
}

/** Spec §6 Dashboard: filters, KPI strip, insights, then the chart grid. */
export function DashboardPage() {
  const { t } = useTranslation();
  const locale = usePrefs((s) => s.locale);
  // Mask mode prints placeholders here instead of blurring (user feedback). Subscribing re-renders the page, and its
  // formatters read the flag; nothing is remounted, so charts keep their state and the layout doesn't move.
  usePrefs((s) => s.mask);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const sample = params.get('sample') === '1';
  const { decide: toDecide, splits: toSplit } = useDecideCounts();
  const [filters, setFilters] = useState<DashFilters>(INITIAL);
  const [preset, setPreset] = useState<Preset>('all');
  const [dragging, setDragging] = useState(false);
  const touch = useMediaQuery('(pointer: coarse)');
  const today = fileDate();
  // The chart grid (and its ~250 KB ECharts chunk) loads once the KPI strip and insights have painted, so it doesn't
  // hold up the text the user reads first (Lighthouse LCP).
  const chartsReady = useAfterIdle();

  // Everything heavy (IndexedDB reads, cost lots, metrics) happens in the dashboard worker.
  const state = useDashboardModel(filters, sample, today);
  const model = state?.model ?? null;

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    setPendingFiles([...e.dataTransfer.files]);
    navigate('/import');
  };

  if (!state) return null;

  if (!sample && state.stats.documents === 0) {
    return (
      <div className="space-y-4" data-mask-text>
        <DashboardWhtBanner />
        <div
          className={cn(
            'mx-auto mt-6 max-w-2xl rounded-card border-2 border-dashed p-5 text-center transition sm:p-8',
            dragging ? 'border-primary bg-primary/5' : 'border-border',
          )}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          data-testid="dashboard-empty"
        >
          <ShieldCheck className="mx-auto size-12 text-primary" aria-hidden />
          <h1 className="mt-3 text-xl font-semibold">{t('dash.emptyTitle')}</h1>
          <p className="mt-2 text-muted-foreground">{t('dashboard.emptyBody')}</p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link
              to="/import"
              className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-primary px-6 py-2 text-left font-medium text-primary-foreground"
            >
              {/* No dragging on a phone: a short label that fits one line. */}
              <FileUp className="size-5 shrink-0" aria-hidden /> {touch ? t('dash.emptyCtaTouch') : t('dash.emptyCta')}
            </Link>
            <Link
              to="/?sample=1"
              className="inline-flex h-12 items-center gap-2 rounded-xl px-4 font-medium text-primary hover:bg-primary/10"
              data-testid="try-sample"
            >
              <FlaskConical className="size-5" aria-hidden /> {t('dash.trySample')}
            </Link>
            <button
              type="button"
              onClick={startTour}
              className="inline-flex h-12 items-center gap-2 rounded-xl border border-primary/40 px-4 font-medium text-primary hover:bg-primary/10"
              data-testid="empty-tour"
            >
              <HandIcon size={22} className="-rotate-12 motion-safe:animate-bounce" /> {t('tour.start')}
            </button>
          </div>
          {/* What the app does, for a first visit and for search engines (they index the rendered page). */}
          <ul
            className="mx-auto mt-6 max-w-md space-y-2 text-left text-sm text-muted-foreground"
            data-testid="dashboard-features"
          >
            {(t('dash.features', { returnObjects: true }) as string[]).map((line) => (
              <li key={line} className="flex gap-2">
                <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                {line}
              </li>
            ))}
          </ul>
          <p className="mt-4 text-xs text-muted-foreground">{t('dash.localOnly')}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative space-y-4" data-mask-text>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h1 className="text-2xl font-semibold">{t('nav.dashboard')}</h1>
        {!sample && <LedgerFacts stats={state.stats} locale={locale} />}
      </div>
      {model && !model.empty && <PriceNotice prices={model.pnl.prices} locale={locale} />}
      {sample && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-card bg-info/15 p-3 text-sm"
          role="status"
          data-testid="sample-banner"
        >
          <span className="flex items-center gap-2">
            <FlaskConical className="size-4" aria-hidden /> {t('dash.sampleBanner')}
          </span>
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <button
              type="button"
              className="inline-flex items-center gap-1 font-medium underline"
              onClick={startTour}
              data-testid="sample-tour"
            >
              <Compass className="size-4" aria-hidden /> {t('tour.start')}
            </button>
            <Link
              to="/experimental?sample=1"
              className="inline-flex items-center gap-1 font-medium underline"
              data-testid="sample-experimental"
            >
              <LineChart className="size-4" aria-hidden /> {t('dash.sampleExperimental')}
            </Link>
            <button
              type="button"
              className="inline-flex items-center gap-1 font-medium underline"
              onClick={() => setParams({})}
            >
              <X className="size-4" aria-hidden /> {t('dash.sampleExit')}
            </button>
          </span>
        </div>
      )}
      {!sample && toDecide > 0 && (
        <Link
          to="/review"
          data-testid="decide-banner"
          className="flex items-center justify-between gap-2 rounded-card bg-danger/10 p-4 font-medium hover:bg-danger/15"
        >
          <span>⛔ {t('review.banner', { count: toDecide })}</span>
          <span className="text-sm underline">{t('review.bannerLink')}</span>
        </Link>
      )}
      {!sample && <SplitDialog count={toSplit} />}
      {!sample && <MassiveSplitDialog hold={toSplit > 0} />}
      {!sample && <MassiveFetchNotice />}
      {!sample && toSplit > 0 && (
        <Link
          to="/review"
          data-testid="split-banner"
          className="flex items-center justify-between gap-2 rounded-card border border-warn/40 bg-warn/15 p-4 font-medium hover:bg-warn/20"
        >
          <span>{t('dash.splitBanner', { count: toSplit })}</span>
          <span className="shrink-0 text-sm underline">{t('dash.splitBannerLink')}</span>
        </Link>
      )}
      {!sample && <DashboardWhtBanner />}
      {model && !model.empty && (
        <Filters
          value={filters}
          preset={preset}
          symbols={model.allSymbols}
          hasThai={state.hasThai}
          today={today}
          onChange={(f, p) => {
            setFilters(f);
            setPreset(p);
          }}
        />
      )}
      {!model || model.empty ? (
        <Card className="text-center text-muted-foreground" data-testid="dashboard-no-trades">
          {t('dash.noTrades')}
        </Card>
      ) : (
        <>
          <KpiStrip m={model} locale={locale} />
          <Insights m={model} locale={locale} />
          {model.tradeCount === 0 ? (
            <Card className="text-center text-muted-foreground" data-testid="dashboard-filtered-empty">
              {t('dash.filteredEmpty')}
            </Card>
          ) : (
            <Suspense fallback={CHARTS_PLACEHOLDER}>
              {chartsReady ? <Widgets m={model} locale={locale} /> : CHARTS_PLACEHOLDER}
            </Suspense>
          )}
        </>
      )}
      {sample && <SampleWatermark label={t('demo.chip')} />}
    </div>
  );
}
