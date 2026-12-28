import { useEffect, useRef } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ArrowRight, CheckCircle2, ListChecks, Table2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { ImportReport } from './importService';
import { SplitQuestions } from './SplitQuestions';
import type { EmidDB } from '@/db/dexie';

interface ImportDoneProps {
  report: ImportReport;
  onAgain(): void;
  /** The dev playground's throwaway database; the app's own one when absent. */
  splitDb?: EmidDB;
  onSplitAnswered?: () => void;
}

const primary =
  'inline-flex min-h-12 items-center gap-2 rounded-xl px-5 text-base font-semibold shadow-sm transition hover:opacity-90';

/**
 * The end of an import: unmistakably "done", with one obvious next step — decide what needs deciding, otherwise go
 * to the Dashboard. It replaces the drop zone at the top of the page and takes focus (it used to sit below a
 * 337-row file list, where nobody saw it).
 */
export function ImportDone({ report, onAgain, splitDb, onSplitAnswered }: ImportDoneProps) {
  const { t } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    window.scrollTo({ top: 0 });
    heading.current?.focus();
  }, []);

  const files = report.summary.ok + report.summary.warn + report.summary.error + report.summary.unsupported;
  const decide = report.toDecide;

  return (
    <section
      className="rounded-card border-2 border-positive/50 bg-positive/10 p-5 sm:p-6"
      aria-labelledby="import-done-title"
      data-testid="import-summary"
    >
      <div className="flex items-start gap-3">
        <CheckCircle2 className="size-10 shrink-0 text-positive" aria-hidden />
        <div className="min-w-0">
          <h2 id="import-done-title" ref={heading} tabIndex={-1} className="text-2xl font-semibold outline-none">
            {t('import.summaryTitle')}
          </h2>
          <p className="mt-1 text-base">
            {t('import.summary', {
              files,
              rows: report.rows,
              dup: report.summary.duplicate,
              review: report.needsReview,
            })}
          </p>
          {report.rejected > 0 && (
            <p className="mt-1 text-sm text-muted-foreground">{t('import.rejected', { count: report.rejected })}</p>
          )}
        </div>
      </div>

      <SplitQuestions
        {...(splitDb ? { db: splitDb } : {})}
        {...(onSplitAnswered ? { onAnswered: onSplitAnswered } : {})}
      />

      {decide > 0 ? (
        <p role="status" className="mt-4 rounded-lg bg-primary/10 p-3 text-sm font-medium" data-testid="decide-banner">
          {t('import.decideBanner', { count: decide })} {t('import.decideHint')}
        </p>
      ) : (
        <p className="mt-4 text-sm text-muted-foreground">
          {report.needsReview > 0 ? t('import.checkHint', { count: report.needsReview }) : t('import.allGood')}
        </p>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {decide > 0 ? (
          <Link to="/review" className={`${primary} bg-primary text-primary-foreground`} data-testid="next-review">
            <ListChecks className="size-5" aria-hidden /> {t('import.toReviewCount', { count: decide })}
            <ArrowRight className="size-5" aria-hidden />
          </Link>
        ) : (
          <Link to="/" className={`${primary} bg-primary text-primary-foreground`} data-testid="next-dashboard">
            {t('import.toDashboard')}
            <ArrowRight className="size-5" aria-hidden />
          </Link>
        )}
        {decide === 0 && report.needsReview > 0 && (
          <Link
            to="/review"
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-card px-4 font-medium shadow-sm"
          >
            <ListChecks className="size-4" aria-hidden /> {t('import.toReview')}
          </Link>
        )}
        <Link
          to="/transactions"
          className="inline-flex h-11 items-center gap-2 rounded-xl bg-card px-4 font-medium shadow-sm"
        >
          <Table2 className="size-4" aria-hidden /> {t('import.toTransactions')}
        </Link>
        <Button variant="ghost" onClick={onAgain}>
          <Upload className="size-4" aria-hidden /> {t('import.again')}
        </Button>
      </div>
    </section>
  );
}
