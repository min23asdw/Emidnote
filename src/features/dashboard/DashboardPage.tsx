import { lazy, Suspense, useMemo, useState, type DragEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { FileUp, FlaskConical, ShieldCheck, X } from 'lucide-react';
import { getDb } from '@/db/dexie';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/cn';
import { formatDate } from '@/lib/format';
import { fileDate } from '@/export/download';
import { usePrefs } from '@/app/prefs';
import { useDecideCount } from '@/features/review/useReviewData';
import { setPendingFiles } from '@/features/import/pendingFiles';
import { buildDashboard, type DashFilters } from './model';
import { sampleTransactions } from './sample';
import { Filters, type Preset } from './Filters';
import { Insights, KpiStrip } from './Summary';

const Widgets = lazy(() => import('./Widgets'));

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
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const sample = params.get('sample') === '1';
  const toDecide = useDecideCount();
  const [filters, setFilters] = useState<DashFilters>(INITIAL);
  const [preset, setPreset] = useState<Preset>('all');
  const [dragging, setDragging] = useState(false);
  const today = fileDate();

  const data = useLiveQuery(async () => {
    const db = getDb();
    const [documents, transactions, needsReview] = await Promise.all([
      db.documents.toArray(),
      db.transactions.toArray(),
      db.documents.where('parseStatus').equals('needs_review').count(),
    ]);
    const counted = transactions.filter((x) => !x.excludedReason);
    return {
      transactions,
      docs: documents.map((d) => ({
        ...(d.fxNote ? { fxNote: d.fxNote } : {}),
        ...(d.effectiveDate ? { effectiveDate: d.effectiveDate } : {}),
        ...(d.voidedBy ? { voidedBy: d.voidedBy } : {}),
      })),
      stats: {
        documents: documents.length,
        counted: counted.length,
        needsReview,
        lastTrade: counted.reduce<string | undefined>((m, x) => (!m || x.tradeDate > m ? x.tradeDate : m), undefined),
      },
    };
  });
  const sampleTx = useMemo(() => (sample ? sampleTransactions(today) : null), [sample, today]);
  const txs = sampleTx ?? data?.transactions;
  const model = useMemo(
    () => (txs ? buildDashboard(txs, sampleTx ? [] : (data?.docs ?? []), filters, today) : null),
    [txs, sampleTx, data?.docs, filters, today],
  );
  const hasThai = useMemo(() => (txs ?? []).some((x) => x.market === 'TH' && !x.excludedReason), [txs]);

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    setPendingFiles([...e.dataTransfer.files]);
    navigate('/import');
  };

  if (!data) return null;

  if (!sample && data.stats.documents === 0) {
    return (
      <div
        className={cn(
          'mx-auto mt-6 max-w-2xl rounded-card border-2 border-dashed p-8 text-center transition',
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
            className="inline-flex h-12 items-center gap-2 rounded-xl bg-primary px-6 font-medium text-primary-foreground"
          >
            <FileUp className="size-5" aria-hidden /> {t('dash.emptyCta')}
          </Link>
          <Link
            to="/?sample=1"
            className="inline-flex h-12 items-center gap-2 rounded-xl px-4 font-medium text-primary hover:bg-primary/10"
            data-testid="try-sample"
          >
            <FlaskConical className="size-5" aria-hidden /> {t('dash.trySample')}
          </Link>
        </div>
        <p className="mt-4 text-xs text-muted-foreground">{t('dash.localOnly')}</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h1 className="text-2xl font-semibold">{t('nav.dashboard')}</h1>
        {!sample && <LedgerFacts stats={data.stats} locale={locale} />}
      </div>
      {sample && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-card bg-info/15 p-3 text-sm"
          role="status"
          data-testid="sample-banner"
        >
          <span className="flex items-center gap-2">
            <FlaskConical className="size-4" aria-hidden /> {t('dash.sampleBanner')}
          </span>
          <button
            type="button"
            className="inline-flex items-center gap-1 font-medium underline"
            onClick={() => setParams({})}
          >
            <X className="size-4" aria-hidden /> {t('dash.sampleExit')}
          </button>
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
      {model && !model.empty && (
        <Filters
          value={filters}
          preset={preset}
          symbols={model.allSymbols}
          hasThai={hasThai}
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
            <Suspense fallback={<div className="h-96 animate-pulse rounded-card bg-muted" aria-busy="true" />}>
              <Widgets m={model} locale={locale} />
            </Suspense>
          )}
        </>
      )}
    </div>
  );
}
