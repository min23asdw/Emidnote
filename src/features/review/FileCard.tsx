import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, FileText, Mail, Search } from 'lucide-react';
import type { SourceDocument } from '@/domain/types';
import { Button } from '@/components/ui/button';
import { formatDate, formatDateTime } from '@/lib/format';
import { bangkokDate, addDays } from '@/parsers/dates';
import { usePrefs } from '@/app/prefs';
import { cn } from '@/lib/cn';

export type FileStatus =
  'counted' | 'voided' | 'suspected' | 'regenerated' | 'superseded' | 'pending' | 'ignored' | 'failed' | 'unsupported';

export function fileStatus(d: SourceDocument): FileStatus {
  if (d.ignoredAt) return 'ignored';
  if (d.parseStatus === 'failed') return 'failed';
  if (d.parseStatus === 'unsupported') return 'unsupported';
  if (d.voidedBy) return 'voided';
  if (d.role === 'REGENERATED') return 'regenerated';
  if (d.role === 'SUPERSEDED') return 'superseded';
  if (d.role === 'REVISION_PENDING') return 'pending';
  if (d.suspectedDuplicateOf) return 'suspected';
  return 'counted';
}

/** Gmail search that finds the e-mail a file came from (spec §10.3.2). */
export function gmailQuery(emailDate: string): string {
  const day = bangkokDate(emailDate) ?? emailDate.slice(0, 10);
  const fmt = (iso: string) => iso.replace(/-/g, '/');
  return `from:dime.co.th after:${fmt(day)} before:${fmt(addDays(day, 1))}`;
}

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

interface FileCardProps {
  doc: SourceDocument;
  label?: string;
  onOpenPdf?: (doc: SourceDocument) => void;
  highlight?: boolean;
}

/** One document as the user knows it: its real file name and where it came from (spec §10.3.2). */
export function FileCard({ doc, label, onOpenPdf, highlight }: FileCardProps) {
  const { t } = useTranslation();
  const locale = usePrefs((s) => s.locale);
  const [copied, setCopied] = useState<'name' | 'gmail' | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const status = fileStatus(doc);
  const rows = doc.parsedRows?.length ?? 0;
  const flash = (what: 'name' | 'gmail') => {
    setCopied(what);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(null), 1500);
  };
  const tone =
    status === 'counted'
      ? 'text-positive'
      : status === 'voided' || status === 'suspected' || status === 'failed'
        ? 'text-negative'
        : 'text-muted-foreground';

  return (
    <div
      className={cn('rounded-xl border bg-background p-3 text-sm', highlight && 'border-primary')}
      data-testid="file-card"
    >
      {label && <p className="mb-1 text-xs font-medium text-muted-foreground">{label}</p>}
      <div className="flex items-start gap-2">
        <FileText className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
        <p className="min-w-0 flex-1 font-medium break-all" data-testid="file-name">
          {doc.fileName}
        </p>
      </div>
      <p className="mt-1 text-muted-foreground">
        {[
          doc.taxInvoiceNo && t('review.file.invoice', { no: doc.taxInvoiceNo }),
          doc.effectiveDate && t('review.file.effective', { date: formatDate(doc.effectiveDate, locale) }),
          doc.issueDate && t('review.file.issued', { date: formatDate(doc.issueDate, locale) }),
          rows > 0 && t('review.file.rows', { count: rows }),
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      <p className="mt-1 flex items-center gap-1 text-muted-foreground">
        <Mail className="size-3.5 shrink-0" aria-hidden />
        {doc.emailDate
          ? doc.emailSubject
            ? t('review.file.fromEmail', { subject: doc.emailSubject, date: formatDateTime(doc.emailDate, locale) })
            : t('review.file.fromEmailNoSubject', { date: formatDateTime(doc.emailDate, locale) })
          : t('review.file.dropped', { date: formatDateTime(doc.importedAt, locale) })}
      </p>
      <p className={cn('mt-1 font-medium', tone)}>{t(`review.file.status.${status}`)}</p>
      <div className="mt-2 flex flex-wrap gap-1">
        <Button size="sm" variant="secondary" onClick={() => void copy(doc.fileName).then((ok) => ok && flash('name'))}>
          <Copy className="size-3.5" aria-hidden />{' '}
          {copied === 'name' ? t('review.file.copied') : t('review.file.copyName')}
        </Button>
        {doc.emailDate && (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void copy(gmailQuery(doc.emailDate!)).then((ok) => ok && flash('gmail'))}
          >
            <Search className="size-3.5" aria-hidden />{' '}
            {copied === 'gmail' ? t('review.file.copied') : t('review.file.copyGmail')}
          </Button>
        )}
        {onOpenPdf && doc.bytes && (
          <Button size="sm" variant="secondary" onClick={() => onOpenPdf(doc)}>
            <FileText className="size-3.5" aria-hidden /> {t('review.file.openPdf')}
          </Button>
        )}
      </div>
    </div>
  );
}
