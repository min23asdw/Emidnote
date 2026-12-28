import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type EmidDB } from '@/db/dexie';
import { isOutdatedStatement, knownDocumentIds, saveDocument, toSourceDocument } from '@/db/repository';
import { parseDocument } from '@/parsers';
import { CLASSIFIER_VERSION } from '@/parsers/versions';
import type { SourceDocument } from '@/domain/types';
import { mfBuy } from '../fixtures/cases';
import { pagesOf } from './helpers';

const meta = {
  fileName: 'Dime_mutual_fund_confirmationNote_X.pdf',
  fileSize: 1,
  importedAt: '2026-12-04T00:00:00Z',
  importBatchId: 'b',
};
const ID = 'f'.repeat(64);

describe('files an older classifier read wrongly are read again', () => {
  let db: EmidDB;
  let n = 0;
  beforeEach(async () => {
    db = openDb(`reread-err-${++n}`);
    await db.open();
  });
  afterEach(async () => {
    await db.delete();
  });

  /** What an older build stored for a fund note: read as a Thai note, errors, no classifier stamp. */
  const misread = (over: Partial<SourceDocument> = {}): SourceDocument => {
    const { classifierVersion: _c, ...rest } = toSourceDocument(ID, true, { kind: 'unknown', pageCount: 3 }, meta);
    return {
      ...rest,
      docType: 'TH_CONFIRMATION_NOTE',
      parserId: 'dime.th.cn@1',
      parserVersion: 1,
      parseStatus: 'needs_review',
      status: 'ERROR',
      ...over,
    };
  };

  it('new files carry the classifier version', () => {
    expect(toSourceDocument(ID, true, { kind: 'unknown', pageCount: 1 }, meta).classifierVersion).toBe(
      CLASSIFIER_VERSION,
    );
  });

  it('a file with errors from an older classifier is outdated; clean, stamped, ignored or failed ones are not', () => {
    expect(isOutdatedStatement(misread())).toBe(true);
    expect(isOutdatedStatement(misread({ classifierVersion: CLASSIFIER_VERSION }))).toBe(false);
    expect(isOutdatedStatement(misread({ status: 'OK', parseStatus: 'parsed' }))).toBe(false);
    expect(isOutdatedStatement(misread({ status: 'WARN' }))).toBe(false);
    expect(isOutdatedStatement(misread({ ignoredAt: '2026-12-05T00:00:00Z' }))).toBe(false);
    expect(isOutdatedStatement(misread({ parseStatus: 'failed' }))).toBe(false);
  });

  it('importing the same fund note again replaces the misread record and keeps what the user decided', async () => {
    await db.documents.put(misread({ emailDate: '2026-12-04T09:47:26Z' }));
    expect((await knownDocumentIds(db)).size).toBe(0); // not "known": the same import reads it again

    const outcome = parseDocument(await pagesOf(mfBuy));
    const fresh = toSourceDocument(ID, true, outcome, meta);
    expect(await saveDocument(db, fresh)).toBe('saved');

    const stored = (await db.documents.get(ID))!;
    expect(stored).toMatchObject({
      docType: 'MF_CONFIRMATION_NOTE',
      status: 'OK',
      classifierVersion: CLASSIFIER_VERSION,
      emailDate: '2026-12-04T09:47:26Z', // where it came from is kept
    });
    expect(stored.parsedRows).toHaveLength(1);
    expect((await knownDocumentIds(db)).has(ID)).toBe(true);
    expect(await saveDocument(db, fresh)).toBe('duplicate'); // and not again
  });
});
