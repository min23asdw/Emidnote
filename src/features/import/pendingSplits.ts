import { splitQuestions, type SplitQuestion } from '@/domain/corporateActions';
import type { ISODate, SourceDocument, Transaction } from '@/domain/types';

/**
 * The split questions still open, from the same inputs the import screen and the Review page use: the nav badge, the
 * Dashboard banner and the Excel export all count these. Pure, so it can run in the dashboard worker.
 */
export function pendingSplitQuestions(
  docs: readonly Pick<SourceDocument, 'docType' | 'statement' | 'ignoredAt'>[],
  transactions: readonly Transaction[],
  ignored: readonly string[],
  known: readonly { symbol: string; date: ISODate }[] = [],
): SplitQuestion[] {
  return splitQuestions(
    docs
      .filter((d) => d.docType === 'OFFSHORE_MONTHLY_STATEMENT' && d.statement?.holdings && !d.ignoredAt)
      .map((d) => d.statement!),
    transactions.filter((t) => !t.excludedReason && t.market === 'OFFSHORE'),
    new Set(ignored),
    known,
  );
}
