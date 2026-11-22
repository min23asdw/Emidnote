import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { AlertTriangle, Ban, CheckCircle2, OctagonX, Pencil } from 'lucide-react';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { formatDate } from '@/lib/format';
import { useShownDec } from '@/app/useShownDec';
import type { TxType } from '@/domain/types';
import type { TxColumn } from '@/export/columns';
import type { RowCheck, TxRow } from '@/export/txRows';

export const TYPE_TONE: Partial<Record<TxType, BadgeTone>> = {
  BUY: 'positive',
  SEL: 'negative',
  REW: 'reward',
  EXC: 'info',
  EXP: 'info',
};

const CHECK_TONE: Record<RowCheck, BadgeTone> = { OK: 'positive', WARN: 'warn', ERROR: 'negative' };
const CHECK_ICON = { OK: CheckCircle2, WARN: AlertTriangle, ERROR: OctagonX };

/** Trades read from the user's own spreadsheet say so: no broker document backs them. */
function ImportedBadge({ row }: { row: TxRow }) {
  const { t } = useTranslation();
  if (!row.imported) return null;
  return (
    <Badge tone="info" title={t('tx.importedHint')} data-testid="imported-badge">
      {t('tx.imported')}
    </Badge>
  );
}

const EXCLUDED_LABEL = {
  VOIDED: 'tx.voided',
  SUSPECTED_DUPLICATE: 'tx.suspected',
  IN_DIME_DOC: 'tx.inDimeDoc',
} as const;
const excludedLabel = (row: TxRow, t: TFunction): string =>
  row.excludedReason ? t(EXCLUDED_LABEL[row.excludedReason]) : '';

/** The table's narrow Type column: the type badge plus an icon link to Review when the row doesn't count. */
export function TypeCell({ row }: { row: TxRow }) {
  const { t } = useTranslation();
  const label = excludedLabel(row, t);
  return (
    <span className="inline-flex items-center gap-1">
      <Badge tone={TYPE_TONE[row.type] ?? 'neutral'}>{row.type}</Badge>
      <ImportedBadge row={row} />
      {row.excludedReason && (
        <Link
          to={`/review?doc=${row.documentId}`}
          title={`${label} · ${t('review.bannerLink')}`}
          aria-label={`${label} · ${t('review.bannerLink')}`}
          onClick={(e) => e.stopPropagation()}
          className="inline-flex size-6 items-center justify-center rounded-full text-warn hover:bg-warn/20"
          data-testid="excluded-badge"
        >
          <Ban className="size-4" aria-hidden />
        </Link>
      )}
    </span>
  );
}

export function TypeBadge({ row, link = true }: { row: TxRow; link?: boolean }) {
  const { t } = useTranslation();
  const excluded = row.excludedReason && (
    <Badge tone="warn" className={link ? 'underline' : undefined} data-testid="excluded-badge">
      {excludedLabel(row, t)}
    </Badge>
  );
  return (
    <span className="inline-flex items-center gap-1">
      <Badge tone={TYPE_TONE[row.type] ?? 'neutral'}>{row.type}</Badge>
      <ImportedBadge row={row} />
      {excluded &&
        (link ? (
          <Link
            to={`/review?doc=${row.documentId}`}
            title={t('review.bannerLink')}
            onClick={(e) => e.stopPropagation()}
          >
            {excluded}
          </Link>
        ) : (
          excluded
        ))}
    </span>
  );
}

export function CheckBadge({ row }: { row: TxRow }) {
  const { t } = useTranslation();
  const Icon = CHECK_ICON[row.check];
  return (
    <span className="inline-flex items-center gap-1">
      <Badge tone={CHECK_TONE[row.check]}>
        <Icon className="mr-1 size-3" aria-hidden />
        {t(`tx.check.${row.check}`)}
      </Badge>
      {row.manualOverride && (
        <span title={t('tx.edited')} aria-label={t('tx.edited')}>
          <Pencil className="size-3 text-muted-foreground" aria-hidden />
        </span>
      )}
    </span>
  );
}

/** One table cell; numbers are right-aligned tabular figures, excluded rows are struck through (spec §8). */
export function TxCell({ row, col, locale }: { row: TxRow; col: TxColumn; locale: 'th' | 'en' }) {
  const dec = useShownDec('real');
  const v = row[col.key];
  switch (col.key) {
    case 'type':
      return <TypeCell row={row} />;
    case 'check':
      return <CheckBadge row={row} />;
    case 'symbol':
      return (
        <span className={row.excludedReason ? 'font-medium line-through' : 'font-medium'}>
          {row.symbol}
          {row.exchangeMic && <span className="ml-1 text-xs text-muted-foreground">{row.exchangeMic}</span>}
        </span>
      );
  }
  if (col.kind === 'date') return <>{formatDate(v as string, locale)}</>;
  if (col.kind === 'num') return <>{dec(v as string | null, col.places)}</>;
  return <span title={String(v ?? '')}>{String(v ?? '')}</span>;
}
