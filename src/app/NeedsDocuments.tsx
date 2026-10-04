import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { FileUp } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { useImportState, type ImportState } from './useHasDocuments';

/** Nav keys of the pages that show nothing until something has been imported (their nav items are disabled too). */
export const NEEDS_DOCUMENTS = new Set(['transactions', 'review', 'tax']);

/**
 * Whether a gated page has anything to show. Review also has work with notices alone: an mbox can bring a
 * cancellation notice before its file (found by the Review e2e test, case C).
 */
export function pageReady(key: string, s: ImportState | undefined): boolean | undefined {
  if (!s) return undefined;
  return key === 'review' ? s.documents || s.notices : s.documents;
}

/**
 * Route wrapper: a page opened by URL before anything was imported says so and links to Import, instead of an empty
 * table. Keeps each page's own hooks untouched.
 */
export function NeedsDocuments({ page, children }: { page: 'transactions' | 'review' | 'tax'; children: ReactNode }) {
  const { t } = useTranslation();
  const ready = pageReady(page, useImportState());
  if (ready !== false) return children;
  const name = t(`nav.${page}`);
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <h1 className="text-2xl font-semibold">{name}</h1>
      <Card className="space-y-3 text-center" data-testid={`${page}-gate`}>
        <p>{t('nav.needsImport', { page: name })}</p>
        <Link
          to="/import"
          className="inline-flex h-11 items-center gap-2 rounded-xl bg-primary px-5 font-medium text-primary-foreground"
        >
          <FileUp className="size-4" aria-hidden /> {t('nav.import')}
        </Link>
      </Card>
    </div>
  );
}
