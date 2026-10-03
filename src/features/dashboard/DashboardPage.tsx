import { Link } from 'react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { FileUp, ShieldCheck } from 'lucide-react';
import { getDb } from '@/db/dexie';
import { Card } from '@/components/ui/card';
import { formatDate } from '@/lib/format';
import { usePrefs } from '@/app/prefs';
import { useDecideCount } from '@/features/review/useReviewData';

function Kpi({ label, value, testId }: { label: string; value: string | number; testId: string }) {
  return (
    <Card>
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="num mt-1 text-2xl font-semibold" data-testid={testId}>
        {value}
      </p>
    </Card>
  );
}

/** M1 dashboard: ledger counts only. The widgets of spec §6.2 arrive in M5. */
export function DashboardPage() {
  const { t } = useTranslation();
  const locale = usePrefs((s) => s.locale);
  const toDecide = useDecideCount();
  const stats = useLiveQuery(async () => {
    const db = getDb();
    const [documents, txs, needsReview] = await Promise.all([
      db.documents.count(),
      db.transactions.toArray(),
      db.documents.where('parseStatus').equals('needs_review').count(),
    ]);
    const counted = txs.filter((x) => !x.excludedReason);
    const lastTrade = counted.reduce<string | undefined>(
      (m, x) => (!m || x.tradeDate > m ? x.tradeDate : m),
      undefined,
    );
    return { documents, counted: counted.length, excluded: txs.length - counted.length, needsReview, lastTrade };
  });

  if (stats && stats.documents === 0) {
    return (
      <Card className="mx-auto mt-10 max-w-lg text-center">
        <ShieldCheck className="mx-auto size-12 text-primary" aria-hidden />
        <h1 className="mt-3 text-xl font-semibold">{t('dashboard.emptyTitle')}</h1>
        <p className="mt-2 text-muted-foreground">{t('dashboard.emptyBody')}</p>
        <Link
          to="/import"
          className="mt-5 inline-flex h-11 items-center gap-2 rounded-xl bg-primary px-5 font-medium text-primary-foreground"
        >
          <FileUp className="size-4" aria-hidden /> {t('dashboard.cta')}
        </Link>
      </Card>
    );
  }
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{t('nav.dashboard')}</h1>
      {toDecide > 0 && (
        <Link
          to="/review"
          data-testid="decide-banner"
          className="flex items-center justify-between gap-2 rounded-card bg-danger/10 p-4 font-medium hover:bg-danger/15"
        >
          <span>⛔ {t('review.banner', { count: toDecide })}</span>
          <span className="text-sm underline">{t('review.bannerLink')}</span>
        </Link>
      )}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Kpi label={t('dashboard.documents')} value={stats?.documents ?? '–'} testId="kpi-documents" />
        <Kpi label={t('dashboard.transactions')} value={stats?.counted ?? '–'} testId="kpi-counted" />
        <Kpi label={t('dashboard.needsReview')} value={stats?.needsReview ?? '–'} testId="kpi-review" />
        <Kpi label={t('dashboard.lastTrade')} value={formatDate(stats?.lastTrade, locale)} testId="kpi-last" />
      </div>
      {stats && stats.excluded > 0 && (
        <p className="text-sm text-muted-foreground">
          {t('dashboard.excluded')}: <span className="num">{stats.excluded}</span>
        </p>
      )}
      <p className="text-sm text-muted-foreground">{t('dashboard.comingSoon')}</p>
    </div>
  );
}
