import { bumpDataRev } from '@/db/dataRev';
import type { EmidDB } from '@/db/dexie';
import { reconcileLedger } from '@/db/repository';
import type { SourceDocument, Transaction } from '@/domain/types';
import { hashString } from '@/lib/hash';
import type { TradeIdentity } from './dedupe';
import type { DraftTx } from './normalize';
import { SPREADSHEET_PARSER_ID } from './types';

export interface CommitInput {
  fileName: string;
  fileSize: number;
  rows: readonly DraftTx[];
}

export interface CommitResult {
  documentId: string;
  imported: number;
}

/** The stored trades a new file is compared with: every trade that still counts as one (voided ones do not). */
export async function existingTrades(db: EmidDB): Promise<TradeIdentity[]> {
  const all = await db.transactions.toArray();
  return all.filter((t) => t.excludedReason !== 'VOIDED');
}

/** One document per import, with its own id, so importing again never overwrites an earlier batch. */
export function buildDocument(input: CommitInput, now: Date, id: string): SourceDocument {
  const parsedRows: Transaction[] = input.rows.map((row, idx) => ({
    ...row,
    id: hashString(`spreadsheet:${id}:${idx}`),
    // Unique per row: the ledger's table has a unique dedupe index, and duplicates were already removed above.
    dedupeKey: `spreadsheet|${id}|${idx}`,
    documentId: id,
  }));
  return {
    id,
    fileName: input.fileName,
    fileSize: input.fileSize,
    docKey: `spreadsheet:${id}`,
    importedAt: now.toISOString(),
    importBatchId: id,
    docType: 'SPREADSHEET',
    parserId: SPREADSHEET_PARSER_ID,
    parserVersion: 1,
    parseStatus: 'parsed',
    encrypted: false,
    pageCount: 0,
    validation: { issues: [] },
    status: 'OK',
    parsedRows,
  };
}

/**
 * Saves the new trades as one document and rebuilds the ledger, all in one transaction: if anything fails, nothing
 * of this import stays. The trades then flow into the ledger, tax and dashboard like parsed ones.
 */
export async function commitImport(db: EmidDB, input: CommitInput): Promise<CommitResult> {
  if (input.rows.length === 0) return { documentId: '', imported: 0 };
  const id = crypto.randomUUID();
  const doc = buildDocument(input, new Date(), id);
  await db.transaction('rw', db.documents, db.cancellations, db.transactions, db.kv, async () => {
    await db.documents.add(doc);
    await reconcileLedger(db);
    await bumpDataRev(db);
  });
  return { documentId: id, imported: input.rows.length };
}
