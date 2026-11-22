import type { DecStr, ISODate, SourceDocument, Transaction } from '@/domain/types';
import { buildTaxModel } from '@/domain/tax/model';
import type { StatementPoint } from '@/domain/tax/statementDividends';
import type { DepositInput } from '@/domain/tax/depositStatements';
import type { CashMovement, Dividend, TaxSettings, TaxYear, ThaiDividend } from '@/domain/tax/types';
import { digestTax, type TaxDigest } from '@/features/dashboard/taxDigest';

/**
 * The Tax page's model, reduced to what the Dashboard draws (remittances by pool, Thai tax per year, latent tax).
 * Built from the same stored records the Tax page reads, with the same engine; never re-implemented.
 */

export interface TaxRecordsInput {
  movements: CashMovement[];
  dividends: Dividend[];
  thaiDividends?: ThaiDividend[];
  taxYears: TaxYear[];
  settings: TaxSettings;
  fxByDate: Map<ISODate, DecStr>;
}

/** The monthly and deposit statements as the tax worker reads them. */
function statementInputs(docs: readonly SourceDocument[]): { statements: StatementPoint[]; deposits: DepositInput[] } {
  const live = docs.filter((d) => !d.ignoredAt);
  return {
    statements: live
      .filter((d) => d.docType === 'OFFSHORE_MONTHLY_STATEMENT' && d.statement)
      .map((d): StatementPoint => ({ ...d.statement!, documentId: d.id })),
    deposits: live
      .filter((d) => d.docType === 'DEPOSIT_STATEMENT' && d.deposit)
      .map((d): DepositInput => ({ documentId: d.id, fileName: d.fileName, deposit: d.deposit! })),
  };
}

export function dashboardTaxDigest(
  transactions: readonly Transaction[],
  docs: readonly SourceDocument[],
  records: TaxRecordsInput,
  today: ISODate,
): TaxDigest {
  const model = buildTaxModel({
    transactions,
    ...records,
    ...statementInputs(docs),
    draftTwoYear: false,
    today,
  });
  return digestTax(model, today);
}

let cache: { key: string; value: TaxDigest | null } | null = null;

/**
 * Once per data version and day. A failing tax engine must not take the whole Dashboard down: the cards that need
 * it then show their empty state (the Tax page reports the error itself).
 */
export function cachedTaxDigest(key: string, build: () => TaxDigest): TaxDigest | null {
  if (cache?.key === key) return cache.value;
  let value: TaxDigest | null;
  try {
    value = build();
  } catch {
    value = null;
  }
  cache = { key, value };
  return value;
}
