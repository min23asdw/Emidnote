import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '@/db/dexie';
import type { DecStr, ISODate, Transaction } from '@/domain/types';
import { buildTaxModel, type TaxModel } from '@/domain/tax/model';
import { todayBangkok } from '@/domain/tax/w8ben';
import type { StatementPoint } from '@/domain/tax/statementDividends';
import type { CashMovement, Dividend, TaxSettings, TaxYear } from '@/domain/tax/types';
import { readFxByDate, readTaxRecords, readTaxSettings } from './taxStore';
import { useTaxSession } from './taxSession';

export interface TaxRaw {
  transactions: Transaction[];
  movements: CashMovement[];
  dividends: Dividend[];
  taxYears: TaxYear[];
  settings: TaxSettings;
  fx: Map<ISODate, DecStr>;
  /** Monthly statement summaries (dividends to date), from the documents table. */
  statements: StatementPoint[];
  /** Stored rows that failed validation and were left out. */
  rejected: number;
}

export interface TaxData {
  raw: TaxRaw;
  model: TaxModel;
  today: ISODate;
}

/**
 * Everything the Tax page needs. The engine runs on the main thread: it reads only the transaction table (no PDFs)
 * and the ledger at real size takes a few milliseconds (DECISIONS.md, M6).
 */
export function useTaxData(): TaxData | undefined {
  const raw = useLiveQuery(async (): Promise<TaxRaw> => {
    const db = getDb();
    const [transactions, records, settings, fx, statementDocs] = await Promise.all([
      db.transactions.toArray(),
      readTaxRecords(db),
      readTaxSettings(db),
      readFxByDate(db),
      db.documents.where('docType').equals('OFFSHORE_MONTHLY_STATEMENT').toArray(),
    ]);
    const statements = statementDocs
      .filter((d) => d.statement && !d.ignoredAt)
      .map((d): StatementPoint => ({ ...d.statement!, documentId: d.id }));
    return { transactions, ...records, settings, fx, statements };
  });
  const draftTwoYear = useTaxSession((s) => s.draftTwoYear);
  const today = todayBangkok();
  const model = useMemo(
    () =>
      raw &&
      buildTaxModel({
        transactions: raw.transactions,
        movements: raw.movements,
        dividends: raw.dividends,
        taxYears: raw.taxYears,
        settings: raw.settings,
        draftTwoYear,
        fxByDate: raw.fx,
        statements: raw.statements,
        today,
      }),
    [raw, draftTwoYear, today],
  );
  return raw && model ? { raw, model, today } : undefined;
}
