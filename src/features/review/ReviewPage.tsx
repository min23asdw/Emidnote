import { useCallback, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ArrowLeft } from 'lucide-react';
import type { SourceDocument } from '@/domain/types';
import { getDb } from '@/db/dexie';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import type { PasswordRequest } from '@/import/coordinator';
import { retryFailed } from '@/features/import/importService';
import { PasswordDialog } from '@/features/import/PasswordDialog';
import { useReviewData } from './useReviewData';
import { IssueList } from './IssueList';
import { IssueDetail } from './IssueDetail';
import { HistoryPanel } from './HistoryPanel';
import { PdfPreview, type PdfTarget } from './PdfPreview';

/** Spec §10.3: split view — problems on the left, the selected problem and its PDF on the right. */
export function ReviewPage() {
  const { t } = useTranslation();
  const data = useReviewData();
  const [params, setParams] = useSearchParams();
  const [pdf, setPdf] = useState<PdfTarget | null>(null);
  const [fileFilter, setFileFilter] = useState('');
  const [request, setRequest] = useState<PasswordRequest | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const answerRef = useRef<((pw: string | null) => void) | null>(null);
  // The PDF password is kept for this page visit only (spec §4.1, §10.3.2); it is never stored.
  const sessionPassword = useRef<string | null>(null);

  const ask = useCallback(
    (req: PasswordRequest) =>
      new Promise<string | null>((resolve) => {
        answerRef.current = resolve;
        setRequest(req);
      }),
    [],
  );
  const answer = (pw: string | null) => {
    setRequest(null);
    answerRef.current?.(pw);
    answerRef.current = null;
  };

  const getPdfPassword = useCallback(
    async (reason: 'NEED' | 'INCORRECT') => {
      if (reason === 'NEED' && sessionPassword.current) return sessionPassword.current;
      const pw = await ask({ reason, fileNames: [] });
      sessionPassword.current = pw;
      return pw;
    },
    [ask],
  );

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

  if (!data) return null;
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

      {data.items.length === 0 ? (
        <Card className="text-center text-muted-foreground" data-testid="review-empty">
          {t('review.allClear')}
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[2fr_3fr]">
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
                  <IssueDetail key={selected.key} item={selected} data={data} onOpenPdf={setPdf} onRetry={retry} />
                  {notice && (
                    <p role="status" className="mt-3 text-sm">
                      {notice}
                    </p>
                  )}
                </Card>
                {pdf && (
                  <PdfPreview
                    key={`${pdf.doc.id}:${pdf.page ?? ''}:${pdf.y ?? ''}`}
                    target={pdf}
                    getPassword={getPdfPassword}
                    onClose={() => setPdf(null)}
                  />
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
