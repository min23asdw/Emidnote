import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '@/db/dexie';

export interface ImportState {
  documents: boolean;
  /** Cancellation notices from an mbox; Review shows them even before their file arrives. */
  notices: boolean;
}

/**
 * What has been imported; undefined while loading (so nothing flickers to "disabled"). Index counts only, so it
 * never reads the stored PDFs.
 */
export function useImportState(): ImportState | undefined {
  return useLiveQuery(async () => {
    const db = getDb();
    const [documents, notices] = await Promise.all([db.documents.count(), db.cancellations.count()]);
    return { documents: documents > 0, notices: notices > 0 };
  });
}

/** Whether any document has been imported; undefined while loading. */
export function useHasDocuments(): boolean | undefined {
  return useImportState()?.documents;
}
