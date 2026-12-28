import { Fragment, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Info, OctagonAlert, TriangleAlert, type LucideIcon } from 'lucide-react';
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

const ICON: Record<Severity, LucideIcon> = { decide: OctagonAlert, check: TriangleAlert, info: Info };
// Colour carries the level on the icon and the left edge, so the list can be scanned without reading.
const TONE: Record<Severity, { icon: string; edge: string }> = {
  decide: { icon: 'text-negative', edge: 'border-l-negative' },
  check: { icon: 'text-warn', edge: 'border-l-warn' },
  info: { icon: 'text-info', edge: 'border-l-info' },
};

/** The file the item is mainly about: the one not counted (A/B/D/E), else the first. */
function mainFile(item: ReviewItem, docs: Map<string, SourceDocument>): string | undefined {
  const id = ['A', 'B', 'D', 'E'].includes(item.kind) ? item.docIds[item.docIds.length - 1] : item.docIds[0];
  return id ? docs.get(id)?.fileName : undefined;
}

interface IssueListProps {
  items: ReviewItem[];
  docs: Map<string, SourceDocument>;
  selected?: string;
  onSelect(key: string): void;
  /** Shown above the "info / handled" group (or last, if that group is empty). */
  beforeInfo?: ReactNode;
}

export function IssueList({ items, docs, selected, onSelect, beforeInfo }: IssueListProps) {
  const { t } = useTranslation();
  const groups: Severity[] = ['decide', 'check', 'info'];
  return (
    <nav aria-label={t('review.title')} className="space-y-4">
      {groups.map((g) => {
        const list = items.filter((i) => i.severity === g);
        if (list.length === 0) return null;
        const content = (
          <ul className="divide-y overflow-hidden rounded-card border bg-card shadow-sm" data-testid={`group-${g}`}>
            {list.map((i) => {
              const file = mainFile(i, docs);
              const Icon = ICON[i.severity];
              const tone = TONE[i.severity];
              // Two problems of one kind in one file look identical; say which one is which.
              const twins = list.filter(
                (o) => o.kind === i.kind && itemTitle(o, t) === itemTitle(i, t) && mainFile(o, docs) === file,
              );
              const nth = twins.indexOf(i) + 1;
              return (
                <li key={i.key}>
                  <button
                    type="button"
                    onClick={() => onSelect(i.key)}
                    aria-current={selected === i.key ? 'true' : undefined}
                    data-testid="issue-row"
                    data-kind={i.kind}
                    className={cn(
                      'flex min-h-11 w-full items-start gap-3 border-l-4 px-3 py-3 text-left transition duration-150 hover:bg-muted',
                      tone.edge,
                      selected === i.key ? 'bg-primary/10' : i.handled && 'opacity-70',
                    )}
                  >
                    <Icon className={cn('mt-0.5 size-5 shrink-0', tone.icon)} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{itemTitle(i, t)}</span>
                      {file && (
                        <span className="block truncate text-xs text-muted-foreground" title={file}>
                          {file}
                        </span>
                      )}
                      {(twins.length > 1 || i.rowIdx !== undefined) && (
                        <span className="block text-xs text-muted-foreground">
                          {[
                            twins.length > 1 ? t('review.effect.nth', { n: nth, m: twins.length }) : null,
                            i.rowIdx !== undefined ? t('review.effect.rowNo', { row: i.rowIdx + 1 }) : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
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
          <Fragment key={g}>
            {g === 'info' && beforeInfo}
            <section aria-label={t(`review.groups.${g}`)}>
              {g === 'info' ? (
                <details open={items.every((i) => i.severity === 'info')}>
                  <summary className="mb-2 cursor-pointer text-sm font-semibold text-muted-foreground">
                    {t(`review.groups.${g}`)} ({list.length})
                  </summary>
                  {content}
                </details>
              ) : (
                <>
                  <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-muted-foreground">
                    {t(`review.groups.${g}`)}
                    <span className="num rounded-full bg-muted px-2 text-xs text-foreground">{list.length}</span>
                  </h2>
                  {content}
                </>
              )}
            </section>
          </Fragment>
        );
      })}
      {!items.some((i) => i.severity === 'info') && beforeInfo}
    </nav>
  );
}
