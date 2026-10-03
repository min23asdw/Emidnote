import type { TxRow } from './txRows';

export type ColKind = 'text' | 'enum' | 'num' | 'date';

/** One column of the transaction view, shared by the table, the CSV and the Excel sheet (spec §8, §7.7). */
export interface TxColumn {
  key: keyof TxRow & string;
  kind: ColKind;
  /** Decimal places shown (num only). */
  places?: number;
  /** Table width in px. */
  width: number;
  hidden?: boolean;
  /** Present in the table only (helpers such as `month`) — exports carry tradeDate instead. */
  tableOnly?: boolean;
}

export const TX_COLUMNS: readonly TxColumn[] = [
  { key: 'tradeDate', kind: 'date', width: 120 },
  { key: 'type', kind: 'enum', width: 96 },
  { key: 'symbol', kind: 'text', width: 170 },
  { key: 'exchangeMic', kind: 'enum', width: 80, hidden: true },
  { key: 'units', kind: 'num', places: 7, width: 130 },
  { key: 'effectivePrice', kind: 'num', places: 4, width: 110 },
  { key: 'unitPrice', kind: 'num', places: 2, width: 100, hidden: true },
  { key: 'currency', kind: 'enum', width: 70 },
  { key: 'grossCcy', kind: 'num', places: 2, width: 110 },
  { key: 'grossThb', kind: 'num', places: 2, width: 120 },
  { key: 'feeCcy', kind: 'num', places: 2, width: 90 },
  { key: 'feeThb', kind: 'num', places: 2, width: 100, hidden: true },
  { key: 'whtCcy', kind: 'num', places: 2, width: 90, hidden: true },
  { key: 'whtThb', kind: 'num', places: 2, width: 100, hidden: true },
  { key: 'totalCcy', kind: 'num', places: 2, width: 110, hidden: true },
  { key: 'totalThb', kind: 'num', places: 2, width: 130 },
  { key: 'impliedFx', kind: 'num', places: 4, width: 90, hidden: true },
  { key: 'settlementDate', kind: 'date', width: 120, hidden: true },
  { key: 'orderId', kind: 'text', width: 110 },
  { key: 'taxInvoiceNo', kind: 'text', width: 210, hidden: true },
  { key: 'fileName', kind: 'text', width: 300, hidden: true },
  { key: 'market', kind: 'enum', width: 100, hidden: true },
  { key: 'instrument', kind: 'enum', width: 100, hidden: true },
  { key: 'check', kind: 'enum', width: 100 },
  { key: 'month', kind: 'text', width: 90, hidden: true, tableOnly: true },
];

export const EXPORT_COLUMNS = TX_COLUMNS.filter((c) => !c.tableOnly);
export const columnByKey = new Map(TX_COLUMNS.map((c) => [c.key, c]));

/** Extra columns only the exports carry, so a CSV/Excel row can be traced back and reconciled. */
export const EXPORT_EXTRA = ['excludedReason', 'manualOverride', 'documentId', 'dedupeKey'] as const;
export type ExportExtra = (typeof EXPORT_EXTRA)[number];
