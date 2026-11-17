import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '@/db/dexie';
import type { AuditEntry, InvoiceCancellation, SourceDocument, Transaction } from '@/domain/types';
import { buildReviewItems, countBySeverity, type ReviewItem, type Severity } from '@/review/items';

export interface ReviewData {
  items: ReviewItem[];
  counts: Record<Severity, number>;
  docs: Map<string, SourceDocument>;
  txByDoc: Map<string, Transaction[]>;
  notices: Map<string, InvoiceCancellation>;
  audit: AuditEntry[];
}

/** Live Review state from IndexedDB; re-renders whenever an import or a decision changes the ledger. */
export function useReviewData(): ReviewData | undefined {
  return useLiveQuery(async () => {
    const db = getDb();
    const [docs, transactions, cancellations, audit] = await Promise.all([
      db.documents.toArray(),
      db.transactions.toArray(),
      db.cancellations.toArray(),
      db.audit.orderBy('at').reverse().toArray(),
    ]);
    const items = buildReviewItems({ docs, transactions, cancellations });
    const txByDoc = new Map<string, Transaction[]>();
    for (const t of transactions) {
      const rows = txByDoc.get(t.documentId);
      if (rows) rows.push(t);
      else txByDoc.set(t.documentId, [t]);
    }
    return {
      items,
      counts: countBySeverity(items),
      docs: new Map(docs.map((d) => [d.id, d])),
      txByDoc,
      notices: new Map(cancellations.map((c) => [c.id, c])),
      audit,
    };
  });
}
