import { useEffect, useRef, useState } from 'react';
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
    for (const t of transactions) txByDoc.set(t.documentId, [...(txByDoc.get(t.documentId) ?? []), t]);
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

const RECOUNT_MS = 1500;

/**
 * Just the "needs a decision" count, for the nav badge and banners (spec §10.3.7). Building the Review list reads
 * every document, so it must not run on each write of a 1,000-file import: a cheap live signature triggers it, and
 * the full count runs at most once per 1.5 s (the last change is always counted).
 */
export function useDecideCount(): number {
  const signature = useLiveQuery(async () => {
    const db = getDb();
    const counts = await Promise.all([
      db.documents.count(),
      db.documents.where('parseStatus').equals('needs_review').count(),
      db.transactions.count(),
      db.cancellations.count(),
      db.audit.count(),
    ]);
    return counts.join(':');
  });
  const [count, setCount] = useState(0);
  const last = useRef(0);
  useEffect(() => {
    if (signature === undefined) return;
    let cancelled = false;
    // Reserve the next slot when scheduling, so a burst of writes yields at most one recount per RECOUNT_MS.
    const now = Date.now();
    const due = Math.max(now, last.current + RECOUNT_MS);
    last.current = due;
    const timer = setTimeout(async () => {
      const db = getDb();
      const [docs, transactions, cancellations] = await Promise.all([
        db.documents.toArray(),
        db.transactions.toArray(),
        db.cancellations.toArray(),
      ]);
      if (!cancelled) setCount(countBySeverity(buildReviewItems({ docs, transactions, cancellations })).decide);
    }, due - now);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [signature]);
  return count;
}
