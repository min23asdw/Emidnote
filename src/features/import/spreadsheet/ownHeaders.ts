import th from '@/i18n/th.json';
import { OWN_COLUMN_FIELD, type OwnHeaders } from './guessMapping';

type ColLabels = Record<string, string>;
const colsOf = (bundle: { tx: { col: ColLabels } }): ColLabels => bundle.tx.col;

/**
 * The header text the app's own export writes for each column, in Thai and English (tx.col.* in both languages), so
 * an export made in either language maps by itself. English is a separate chunk, fetched only when this runs.
 */
export async function loadOwnHeaders(): Promise<OwnHeaders> {
  const en = colsOf((await import('@/i18n/en.json')).default);
  const thCols = colsOf(th);
  return ownHeadersFrom(thCols, en);
}

export function ownHeadersFrom(...languages: readonly ColLabels[]): OwnHeaders {
  return Object.fromEntries(
    Object.keys(OWN_COLUMN_FIELD).map((key) => [key, languages.map((l) => l[key]).filter((v): v is string => !!v)]),
  );
}
