import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import type { ImportFailure } from './importErrors';

const seeImported =
  'inline-flex min-h-11 items-center rounded-xl bg-card px-4 font-medium shadow-sm transition hover:opacity-90';

/** The import failed: say why, keep what was read, offer a retry and a look at what was saved. */
export function ImportFailed({ reason, onRetry }: { reason: ImportFailure; onRetry(): void }) {
  const { t } = useTranslation();
  return (
    <Card role="alert" className="border-danger/40" data-testid="import-failed">
      <CardTitle>{t('import.failed')}</CardTitle>
      <p className="mt-2 text-sm">{t(`import.failReason.${reason}`)}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="secondary" className="min-h-11" onClick={onRetry}>
          {t('import.retry')}
        </Button>
        <Link to="/transactions" className={seeImported}>
          {t('import.seeImported')}
        </Link>
      </div>
    </Card>
  );
}

/** The user pressed stop: a calm state, not an error. */
export function ImportStopped({ onAgain }: { onAgain(): void }) {
  const { t } = useTranslation();
  return (
    <Card role="status" data-testid="import-stopped">
      <p className="text-sm">{t('import.stopped')}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="secondary" className="min-h-11" onClick={onAgain}>
          {t('import.again')}
        </Button>
        <Link to="/transactions" className={seeImported}>
          {t('import.seeImported')}
        </Link>
      </div>
    </Card>
  );
}
