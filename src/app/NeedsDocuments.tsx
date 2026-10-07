import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { FileUp } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { useImportState, type ImportState } from './useHasDocuments';

/** Nav keys of the pages that need imported documents; before any import they show the demo data instead. */
export const NEEDS_DOCUMENTS = new Set(['transactions', 'review', 'tax']);

/**
 * Whether a page has the user's own data to show. Review also has work with notices alone: an mbox can bring a
 * cancellation notice before its file (found by the Review e2e test, case C).
 */
export function pageReady(key: string, s: ImportState | undefined): boolean | undefined {
  if (!s) return undefined;
  return key === 'review' ? s.documents || s.notices : s.documents;
}

const skeleton = <div className="h-64 animate-pulse rounded-card bg-muted" aria-busy="true" />;

/**
 * Route wrapper. With the user's own documents the page shows them; before any import it shows the demo data (user
 * feedback: a tour of what each page does), which the layout has already switched the page's database to.
 */
export function NeedsDocuments({ page, children }: { page: 'transactions' | 'review' | 'tax'; children: ReactNode }) {
  const ready = pageReady(page, useImportState());
  if (ready === undefined) return skeleton;
  if (ready) return children;
  return <DemoData page={page}>{children}</DemoData>;
}

/** The demo database is filled on first use (a few seconds, once per tab); the page renders once it is ready. */
function DemoData({ page, children }: { page: 'transactions' | 'review' | 'tax'; children: ReactNode }) {
  const { t } = useTranslation();
  const [state, setState] = useState<'seeding' | 'ready' | 'failed'>('seeding');
  useEffect(() => {
    let live = true;
    import('@/features/demo/demoSeed')
      .then((m) => m.ensureDemo())
      .then(
        () => live && setState('ready'),
        () => live && setState('failed'),
      );
    return () => {
      live = false;
    };
  }, []);
  if (state === 'ready') return children;
  const name = t(`nav.${page}`);
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <h1 className="text-2xl font-semibold">{name}</h1>
      {state === 'seeding' ? (
        <Card className="space-y-3 text-center" aria-busy="true" data-testid="demo-seeding">
          <p className="text-muted-foreground">{t('demo.seeding')}</p>
          {skeleton}
        </Card>
      ) : (
        // The demo could not be prepared: the page still says how to get going.
        <Card className="space-y-3 text-center" data-testid={`${page}-gate`}>
          <p>{t('nav.needsImport', { page: name })}</p>
          <Link
            to="/import"
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-primary px-5 font-medium text-primary-foreground"
          >
            <FileUp className="size-4" aria-hidden /> {t('nav.import')}
          </Link>
        </Card>
      )}
    </div>
  );
}
