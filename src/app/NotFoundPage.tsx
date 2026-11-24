import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';

/** The `*` route: a calm dead end with a way back, inside the normal Layout. */
export function NotFoundPage() {
  const { t } = useTranslation();
  return (
    <section className="mx-auto max-w-md space-y-3 py-10 text-center" data-testid="not-found">
      <h1 className="text-xl font-semibold">{t('app.notFound.title')}</h1>
      <p className="text-sm text-muted-foreground">{t('app.notFound.body')}</p>
      <Link to="/" className="inline-flex min-h-11 items-center text-sm underline underline-offset-2">
        {t('app.home')}
      </Link>
    </section>
  );
}
