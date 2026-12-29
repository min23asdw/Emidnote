import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { getDb } from '@/db/dexie';
import { readFetchError } from '@/features/transactions/splitStore';

/**
 * The automatic Massive fetch failed in a way only the user can fix (the key was refused, the plan's limit). The note
 * goes away by itself after the next successful fetch.
 */
export function MassiveFetchNotice() {
  const { t } = useTranslation();
  const db = getDb();
  const error = useLiveQuery(() => readFetchError(db), [db]);
  if (!error) return null;
  return (
    <Link
      to="/experimental"
      data-testid="massive-fetch-error"
      className="flex items-center justify-between gap-2 rounded-card border border-warn/40 bg-warn/15 p-4 font-medium hover:bg-warn/20"
    >
      <span>{t(`dash.massiveError.${error}`)}</span>
      <span className="text-sm underline">{t('dash.massiveError.link')}</span>
    </Link>
  );
}
