import type { DecStr, ISODate, SourceDocument } from '@/domain/types';

/** One file in the `Documents` sheet (spec §7.7: summary per file + validation). */
export interface DocRow {
  fileName: string;
  taxInvoiceNo: string;
  docType: string;
  effectiveDate: ISODate | '';
  issueDate: ISODate | '';
  role: string;
  status: string;
  parseStatus: string;
  counted: string;
  rows: number;
  totalBuyTHB: DecStr | null;
  totalSellTHB: DecStr | null;
  totalFeeExVatTHB: DecStr | null;
  totalVatTHB: DecStr | null;
  fxRate: DecStr | null;
  issues: string;
  source: string;
  importedAt: string;
  sha256: string;
}

/** Why a file's rows don't count, or '' when they do. */
function exclusion(d: SourceDocument): string {
  if (d.ignoredAt) return 'IGNORED';
  if (d.parseStatus === 'failed') return `FAILED_${d.failReason ?? 'CORRUPT'}`;
  if (d.parseStatus === 'unsupported') return 'UNSUPPORTED';
  if (d.voidedBy) return 'VOIDED';
  if (d.role && d.role !== 'PRIMARY') return d.role;
  if (d.suspectedDuplicateOf) return 'SUSPECTED_DUPLICATE';
  return '';
}

export const DOC_COLUMNS: readonly (keyof DocRow)[] = [
  'fileName',
  'taxInvoiceNo',
  'docType',
  'effectiveDate',
  'issueDate',
  'status',
  'counted',
  'rows',
  'totalBuyTHB',
  'totalSellTHB',
  'totalFeeExVatTHB',
  'totalVatTHB',
  'fxRate',
  'issues',
  'role',
  'parseStatus',
  'source',
  'importedAt',
  'sha256',
];

export function buildDocRows(docs: readonly SourceDocument[]): DocRow[] {
  return docs
    .map((d) => {
      const open = d.validation.issues.filter((i) => !i.ackAt);
      const why = exclusion(d);
      return {
        fileName: d.fileName,
        taxInvoiceNo: d.taxInvoiceNo ?? '',
        docType: d.docType,
        effectiveDate: d.effectiveDate ?? '',
        issueDate: d.issueDate ?? '',
        role: d.role ?? '',
        status: d.status,
        parseStatus: d.parseStatus,
        counted: why === '' ? 'YES' : `NO (${why})`,
        rows: d.parsedRows?.length ?? 0,
        totalBuyTHB: d.summary?.totalBuyTHB ?? null,
        totalSellTHB: d.summary?.totalSellTHB ?? null,
        totalFeeExVatTHB: d.summary?.totalFeeExVatTHB ?? null,
        totalVatTHB: d.summary?.totalVatTHB ?? null,
        fxRate: d.fxNote?.rate ?? null,
        issues: open.map((i) => `${i.level} ${i.rule}${i.rowIdx !== undefined ? `#${i.rowIdx + 1}` : ''}`).join(', '),
        source: d.emailDate ? `email ${d.emailDate}` : 'file',
        importedAt: d.importedAt,
        sha256: d.id,
      };
    })
    .sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate) || a.fileName.localeCompare(b.fileName));
}
