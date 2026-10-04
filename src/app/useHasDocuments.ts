import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '@/db/dexie';

/**
 * Whether any document has been imported; undefined while loading (so nothing flickers to "disabled").
 * An index count, so it never reads the stored PDFs.
 */
export function useHasDocuments(): boolean | undefined {
  return useLiveQuery(async () => (await getDb().documents.count()) > 0);
}
