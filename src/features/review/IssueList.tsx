import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { ReviewItem, Severity } from '@/review/items';
import type { SourceDocument } from '@/domain/types';
import { formatDec } from '@/lib/format';
import { cn } from '@/lib/cn';

export function itemTitle(item: ReviewItem, t: TFunction): string {
  switch (item.kind) {
    case 'A':
      return item.variant === 'MANUAL_VOID'
        ? t('review.kinds.A.manualVoidTitle')
        : item.variant === 'KEEP_BOTH'
          ? t('review.kinds.A.keepBothTitle')
          : t('review.kinds.A.title');
    case 'C':
      return item.variant === 'DISMISSED'
        ? t('review.kinds.C.titleDismissed')
        : item.variant === 'UNKNOWN'
          ? t('review.kinds.C.titleUnknown')
          : t('review.kinds.C.title');
    case 'E':
      return item.variant === 'PENDING' ? t('review.kinds.E.titlePending') : t('review.kinds.E.titleSuperseded');
    case 'J':
      return item.variant === 'IGNORED' ? t('review.kinds.J.titleIgnored') : t('review.kinds.J.title');
    default:
      return t(`review.kinds.${item.kind}.title`);
  }
}

const ICON: Record<Severity, string> = { decide: '⛔', check: '⚠️', info: 'ℹ️' };

/** The file the item is mainly about: the one not counted (A/B/D/E), else the first. */
function mainFile(item: ReviewItem, docs: Map<string, SourceDocument>): string | undefined {
  // A group of copies of one original: [original, newest copy, …] → "newest copy +N".
  if (item.kind === 'A' && item.docIds.length > 2) {
    const first = docs.get(item.docIds[1]!)?.fileName;
    return first ? `${first} +${item.docIds.length - 2}` : undefined;
  }
  const id = ['A', 'B', 'D', 'E'].includes(item.kind) ? item.docIds[item.docIds.length - 1] : item.docIds[0];
  return id ? docs.get(id)?.fileName : undefined;
}

interface IssueListProps {
  items: ReviewItem[];
  docs: Map<string, SourceDocument>;
  selected?: string;
  onSelect(key: string): void;
}

export function IssueList({ items, docs, selected, onSelect }: IssueListProps) {
  const { t } = useTranslation();
  const groups: Severity[] = ['decide', 'check', 'info'];
  return (
    <nav aria-label={t('review.title')} className="space-y-4">
      {groups.map((g) => {
        const list = items.filter((i) => i.severity === g);
        if (list.length === 0) return null;
        const content = (
          <ul className="divide-y overflow-hidden rounded-card border bg-card" data-testid={`group-${g}`}>
            {list.map((i) => {
              const file = mainFile(i, docs);
              return (
                <li key={i.key}>
                  <button
                    type="button"
                    onClick={() => onSelect(i.key)}
                    aria-current={selected === i.key ? 'true' : undefined}
                    data-testid="issue-row"
                    data-kind={i.kind}
                    className={cn(
                      'flex min-h-11 w-full items-start gap-2 px-3 py-2.5 text-left transition hover:bg-muted',
                      selected === i.key && 'bg-primary/10',
                    )}
                  >
                    <span aria-hidden>{ICON[i.severity]}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{itemTitle(i, t)}</span>
                      {file && (
                        <span className="block truncate text-xs text-muted-foreground" title={file}>
                          {file}
                        </span>
                      )}
                      {i.effect.rows > 0 && !i.handled && (
                        <span className="mt-1 inline-block rounded-full bg-negative/10 px-2 text-xs text-negative">
                          {t('review.effect.notCounted', { rows: i.effect.rows, thb: formatDec(i.effect.thb) })}
                        </span>
                      )}
                    </span>
                    <span className="sr-only">{i.handled ? t('review.handled') : t(`review.level.${i.severity}`)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        );
        return (
          <section key={g} aria-label={t(`review.groups.${g}`)}>
            {g === 'info' ? (
              <details open={items.every((i) => i.severity === 'info')}>
                <summary className="mb-2 cursor-pointer text-sm font-semibold text-muted-foreground">
                  {t(`review.groups.${g}`)} ({list.length})
                </summary>
                {content}
              </details>
            ) : (
              <>
                <h2 className="mb-2 text-sm font-semibold text-muted-foreground">
                  {t(`review.groups.${g}`)} ({list.length})
                </h2>
                {content}
              </>
            )}
          </section>
        );
      })}
    </nav>
  );
}
