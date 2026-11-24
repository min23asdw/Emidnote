import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';

/**
 * errorElement of the root route. It replaces Layout when something above the page throws, so it stands alone:
 * no vault, prefs or database state, only translations and plain links. Nothing is logged or sent anywhere.
 */
export function RouteError() {
  const { t } = useTranslation();
  return (
    <main id="main" className="mx-auto max-w-md px-4 py-16">
      <div
        role="alert"
        className="space-y-3 rounded-card border border-danger/40 bg-danger/10 p-5"
        data-testid="route-error"
      >
        <p className="font-medium">{t('app.crash.title')}</p>
        <p className="text-sm">{t('app.crash.body')}</p>
        <div className="flex flex-wrap gap-3 text-sm">
          <button type="button" className="min-h-11 underline" onClick={() => location.reload()}>
            {t('app.crash.reload')}
          </button>
          <Link to="/settings#backup" className="inline-flex min-h-11 items-center underline">
            {t('app.crash.backup')}
          </Link>
        </div>
      </div>
    </main>
  );
}
