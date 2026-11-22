import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { getDb } from '@/db/dexie';
import { usePrefs } from '@/app/prefs';
import { Note, yearLabel } from './ui';

/** How many of a year's trades came from the user's own spreadsheet and so have no broker document behind them. */
async function countImported(year: number): Promise<number> {
  const db = getDb();
  const ids = new Set(await db.documents.where('docType').equals('SPREADSHEET').primaryKeys());
  if (ids.size === 0) return 0;
  return db.transactions
    .where('tradeDate')
    .between(`${year}-01-01`, `${year}-12-31`, true, true)
    .filter((t) => ids.has(t.documentId) && t.excludedReason !== 'VOIDED' && t.excludedReason !== 'IN_DIME_DOC')
    .count();
}

export function ImportedTradesNotice({ year }: { year: number }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const count = useLiveQuery(() => countImported(year), [year]);
  if (!count) return null;
  return (
    <Note tone="warn" testId="tax-imported-notice">
      {t('tax.importedTrades', { count, year: yearLabel(year, locale) })}
    </Note>
  );
}
