import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, Mail } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { buildReport, reportMailtoPacked } from '@/review/report';
import type { ReviewData } from './useReviewData';

/**
 * One click: the report (no personal data, see review/report.ts) goes to the clipboard in full and the person's own
 * mail program opens with it as the body. The app sends nothing itself. The report is built only on the click.
 */
export function ReportCard({ data }: { data: Pick<ReviewData, 'items' | 'docs'> }) {
  const { t } = useTranslation();
  const [note, setNote] = useState<string | null>(null);

  const send = async () => {
    const report = buildReport(data.items, data.docs);
    // Where the browser can share files (phones, Safari, some Chrome), hand the whole report over as an attachment:
    // a mail link cannot carry one. Elsewhere, or if sharing fails, fall back to the mail link below.
    try {
      const file = new File([report], 'emidnote-problem-report.txt', { type: 'text/plain' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: t('review.report.subject') });
        setNote(t('review.report.shared'));
        return;
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return; // the person closed the share sheet
    }
    const { href, truncated, packed } = await reportMailtoPacked(report, t('review.report.subject'));
    // clipboard is missing outside secure contexts, and refuses without focus: the mail still opens either way.
    void Promise.resolve(navigator.clipboard?.writeText(report)).catch(() => undefined);
    setNote(t(truncated ? 'review.report.openedLong' : packed ? 'review.report.openedPacked' : 'review.report.opened'));
    window.location.href = href;
  };

  // The mail link has a length limit, so a long report is cut there. The file always holds the whole report.
  const download = () => {
    const report = buildReport(data.items, data.docs);
    const url = URL.createObjectURL(new Blob([report], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'emidnote-problem-report.txt';
    a.click();
    URL.revokeObjectURL(url);
    setNote(t('review.report.downloaded'));
  };

  return (
    <Card className="space-y-2 text-sm" data-testid="report-card">
      <p className="text-muted-foreground">{t('review.report.hint')}</p>
      <Button variant="secondary" onClick={() => void send()} data-testid="send-report">
        <Mail className="size-4" aria-hidden /> {t('review.report.button')}
      </Button>{' '}
      <Button variant="secondary" onClick={download} data-testid="download-report">
        <Download className="size-4" aria-hidden /> {t('review.report.download')}
      </Button>
      {note && (
        <p role="status" className="text-muted-foreground" data-testid="report-note">
          {note}
        </p>
      )}
    </Card>
  );
}
