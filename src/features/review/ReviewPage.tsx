import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Mail } from 'lucide-react';
import type { SourceDocument } from '@/domain/types';
import { getDb } from '@/db/dexie';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { retryFailed } from '@/features/import/importService';
import { RereadStatements } from '@/features/tax/RereadStatements';
import { PasswordDialog } from '@/features/import/PasswordDialog';
import { useReviewData } from './useReviewData';
import { IssueList } from './IssueList';
import { IssueDetail } from './IssueDetail';
import { HistoryPanel } from './HistoryPanel';
import { PdfPreview, type PdfTarget } from './PdfPreview';
import { usePasswordPrompt } from './usePasswordPrompt';
import { buildReport, reportMailto } from '@/review/report';
import { SplitQuestions } from '@/features/import/SplitQuestions';

/** Spec §10.3: split view — problems on the left, the selected problem and its PDF on the right. */
export function ReviewPage() {
  const { t } = useTranslation();
  const data = useReviewData();
  const [params, setParams] = useSearchParams();
  const [pdf, setPdf] = useState<PdfTarget | null>(null);
  const pdfBox = useRef<HTMLDivElement>(null);
  const openCount = useRef(0);
  // Every click gets a new nonce, so opening the same file again (after closing the password prompt, say) still reacts.
  const openPdfTarget = useCallback((target: PdfTarget) => setPdf({ ...target, nonce: ++openCount.current }), []);
  const [fileFilter, setFileFilter] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [reportNote, setReportNote] = useState<string | null>(null);
  const { request, answer, ask, getPdfPassword } = usePasswordPrompt();

  const retry = useCallback(
    async (docs: SourceDocument[]) => {
      const r = await retryFailed(getDb(), docs, {
        onQueue: () => undefined,
        onState: () => undefined,
        askPassword: ask,
      });
      setNotice(
        t('review.kinds.K.retryDone', {
          ok: r.summary.ok + r.summary.warn + r.summary.error,
          failed: r.summary.skipped + r.summary.failed,
        }),
      );
    },
    [ask, t],
  );

  const items = useMemo(() => {
    if (!data) return [];
    if (!fileFilter) return data.items;
    return data.items.filter((i) => i.docIds.includes(fileFilter));
  }, [data, fileFilter]);

  // Deep links: ?issue=<key> or ?doc=<id> (spec §10.3.7).
  const docParam = params.get('doc');
  const selectedKey =
    params.get('issue') ??
    (docParam
      ? (data?.items.find((i) => i.docIds.includes(docParam) && !i.handled)?.key ??
        data?.items.find((i) => i.docIds.includes(docParam))?.key)
      : undefined);
  const selected = data?.items.find((i) => i.key === selectedKey);
  const select = (key: string | null) => {
    setPdf(null);
    setNotice(null);
    setParams(key ? { issue: key } : {}, { replace: false });
  };

  // The preview opens below the detail card, often off screen: bring it into view so the click visibly did something.
  useEffect(() => {
    if (!pdf) return;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    pdfBox.current?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
  }, [pdf]);

  if (!data) return null;
  // One click: the report goes to the clipboard in full and an email opens with it as the body (cut if too long).
  const sendReport = () => {
    const report = buildReport(data.items, data.docs);
    const { href, truncated } = reportMailto(report, t('review.report.subject'));
    void navigator.clipboard?.writeText(report).catch(() => undefined);
    setReportNote(t(truncated ? 'review.report.opened_long' : 'review.report.opened'));
    window.location.href = href;
  };
  const fileOptions = [
    ...new Map(data.items.flatMap((i) => i.docIds).map((id) => [id, data.docs.get(id)?.fileName ?? id])).entries(),
  ].sort((a, b) => a[1].localeCompare(b[1]));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{t('review.title')}</h1>
          <p className="text-sm text-muted-foreground" data-testid="review-summary">
            {t('review.summary', data.counts)}
          </p>
        </div>
        <Button variant="secondary" onClick={sendReport} disabled={data.items.length === 0} data-testid="send-report">
          <Mail className="size-4" aria-hidden /> {t('review.report.button')}
        </Button>
        {fileOptions.length > 1 && (
          <label className="text-sm">
            <span className="sr-only">{t('review.filterFile')}</span>
            <select
              className="h-11 max-w-[80vw] rounded-xl border bg-background px-3"
              value={fileFilter}
              onChange={(e) => setFileFilter(e.target.value)}
            >
              <option value="">{t('review.filterAll')}</option>
              {fileOptions.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {reportNote && (
        <p role="status" className="text-sm text-muted-foreground" data-testid="report-note">
          {reportNote}
        </p>
      )}
      <RereadStatements testId="reread-review" />
      <SplitQuestions />

      {data.items.length === 0 ? (
        <Card className="text-center text-muted-foreground" data-testid="review-empty">
          {t('review.allClear')}
        </Card>
      ) : (
        // minmax(0, …): a long file name must not widen the column past the screen (it pushed the page sideways).
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div className={selected ? 'hidden lg:block' : undefined}>
            <IssueList
              items={items}
              docs={data.docs}
              {...(selected ? { selected: selected.key } : {})}
              onSelect={select}
            />
            <div className="mt-4">
              <HistoryPanel audit={data.audit} docs={data.docs} />
            </div>
          </div>
          <div className={selected ? undefined : 'hidden lg:block'}>
            {selected ? (
              <div className="space-y-4">
                <Button variant="ghost" className="lg:hidden" onClick={() => select(null)}>
                  <ArrowLeft className="size-4" aria-hidden /> {t('review.back')}
                </Button>
                <Card>
                  <IssueDetail
                    key={selected.key}
                    item={selected}
                    data={data}
                    onOpenPdf={openPdfTarget}
                    onRetry={retry}
                  />
                  {notice && (
                    <p role="status" className="mt-3 text-sm">
                      {notice}
                    </p>
                  )}
                </Card>
                {pdf && (
                  <div ref={pdfBox} className="scroll-mt-20">
                    <PdfPreview
                      key={`${pdf.doc.id}:${pdf.page ?? ''}:${pdf.y ?? ''}:${pdf.nonce ?? 0}`}
                      target={pdf}
                      getPassword={getPdfPassword}
                      onClose={() => setPdf(null)}
                    />
                  </div>
                )}
              </div>
            ) : (
              <Card className="text-center text-muted-foreground">{t('review.selectHint')}</Card>
            )}
          </div>
        </div>
      )}
      <PasswordDialog request={request} onAnswer={answer} />
    </div>
  );
}
