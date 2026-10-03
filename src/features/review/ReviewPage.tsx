import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { getDb } from '@/db/dexie';
import { reconcileLedger } from '@/db/repository';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { formatDate } from '@/lib/format';
import { usePrefs } from '@/app/prefs';
import type { SourceDocument } from '@/domain/types';

function needsAttention(d: SourceDocument): boolean {
  return d.status === 'ERROR' || d.status === 'WARN' || d.parseStatus === 'needs_review' || !!d.voidedBy;
}

/** M1 review list. The split view with PDF preview and editing (spec §10.3) is M2. */
export function ReviewPage() {
  const { t } = useTranslation();
  const locale = usePrefs((s) => s.locale);
  const data = useLiveQuery(async () => {
    const db = getDb();
    const docs = (await db.documents.toArray()).filter(needsAttention);
    const cancellations = await db.cancellations.toArray();
    return { docs, cancellations };
  });

  const keepBoth = async (id: string) => {
    const db = getDb();
    await db.documents.update(id, { duplicateResolution: 'KEEP_BOTH' });
    await reconcileLedger(db);
  };

  if (data && data.docs.length === 0 && data.cancellations.length === 0) {
    return <Card className="text-center text-muted-foreground">{t('review.allClear')}</Card>;
  }
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{t('review.title')}</h1>
      {data && data.cancellations.length > 0 && (
        <Card>
          <CardTitle>{t('review.cancellations')}</CardTitle>
          <ul className="mt-3 divide-y text-sm">
            {data.cancellations.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  {c.subject ?? c.kind} ·{' '}
                  {c.cancelledInvoiceNo ?? (c.cancelledRef ? formatDate(c.cancelledRef.effectiveDate, locale) : '')}
                </span>
                <Badge tone={c.status === 'RESOLVED' ? 'positive' : 'warn'}>
                  {c.status === 'RESOLVED' ? t('review.resolved') : t('review.unresolved')}
                </Badge>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {data && data.docs.length > 0 && (
        <Card>
          <CardTitle>{t('review.documents')}</CardTitle>
          <ul className="mt-3 divide-y text-sm" data-testid="review-docs">
            {data.docs.map((d) => (
              <li key={d.id} className="space-y-1 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{d.taxInvoiceNo ?? d.fileName}</span>
                  <Badge tone={d.status === 'ERROR' ? 'negative' : 'warn'}>{d.status}</Badge>
                  {d.voidedBy && <Badge tone="neutral">{t('review.voided')}</Badge>}
                  {d.suspectedDuplicateOf && <Badge tone="warn">{t('review.suspected')}</Badge>}
                  {d.role === 'REGENERATED' && <Badge tone="neutral">{t('review.regenerated')}</Badge>}
                </div>
                <ul className="list-disc pl-5 text-muted-foreground">
                  {d.validation.issues.map((i, n) => (
                    <li key={n}>
                      <span className="font-mono text-xs">{i.rule}</span> {i.message}
                    </li>
                  ))}
                </ul>
                {d.suspectedDuplicateOf && (
                  <Button size="sm" variant="secondary" onClick={() => void keepBoth(d.id)}>
                    {t('review.keepBoth')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      <p className="text-xs text-muted-foreground">{t('review.note')}</p>
    </div>
  );
}
