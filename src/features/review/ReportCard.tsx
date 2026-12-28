import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Mail } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { buildReport, reportMailto } from '@/review/report';
import type { ReviewData } from './useReviewData';

/**
 * One click: the report (no personal data, see review/report.ts) goes to the clipboard in full and the person's own
 * mail program opens with it as the body. The app sends nothing itself. The report is built only on the click.
 */
export function ReportCard({ data }: { data: Pick<ReviewData, 'items' | 'docs'> }) {
  const { t } = useTranslation();
  const [note, setNote] = useState<string | null>(null);

  const send = () => {
    const report = buildReport(data.items, data.docs);
    const { href, truncated } = reportMailto(report, t('review.report.subject'));
    // clipboard is missing outside secure contexts, and refuses without focus: the mail still opens either way.
    void Promise.resolve(navigator.clipboard?.writeText(report)).catch(() => undefined);
    setNote(t(truncated ? 'review.report.openedLong' : 'review.report.opened'));
    window.location.href = href;
  };

  return (
    <Card className="space-y-2 text-sm" data-testid="report-card">
      <p className="text-muted-foreground">{t('review.report.hint')}</p>
      <Button variant="secondary" onClick={send} data-testid="send-report">
        <Mail className="size-4" aria-hidden /> {t('review.report.button')}
      </Button>
      {note && (
        <p role="status" className="text-muted-foreground" data-testid="report-note">
          {note}
        </p>
      )}
    </Card>
  );
}
