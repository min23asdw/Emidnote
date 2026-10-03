// Data model from spec §3. Money and share units are decimal strings; dates are ISO `YYYY-MM-DD`.
// Additions beyond §3 are marked "M1:" and recorded in DECISIONS.md.

export type DecStr = string;
export type ISODate = string;
export type Ccy = 'USD' | 'THB' | (string & {});

export type DocType =
  | 'OFFSHORE_CONFIRMATION_NOTE'
  | 'TH_CONFIRMATION_NOTE'
  | 'OFFSHORE_MONTHLY_STATEMENT'
  | 'FCD_STATEMENT'
  | 'DIVIDEND_NOTICE'
  | 'ANNUAL_OFFSHORE_SUMMARY'
  | 'UNKNOWN';

export type ParseStatus = 'pending' | 'parsed' | 'needs_review' | 'failed' | 'unsupported';
export type DocStatus = 'OK' | 'WARN' | 'ERROR' | 'DUPLICATE';

export type IssueLevel = 'WARN' | 'ERROR';
export interface ValidationIssue {
  rule: string; // 'V1'..'V10', 'H1' (header cross-check), 'P*' (parser)
  level: IssueLevel;
  message: string;
  rowIdx?: number;
  /** Numbers behind the issue, as strings, for the Review UI. Never contains PII. */
  details?: Record<string, string>;
}
export interface ValidationResult {
  issues: ValidationIssue[];
}

/** M1: how a document relates to others that share its taxInvoiceNo (spec §4.6). */
export type DocRole = 'PRIMARY' | 'REGENERATED' | 'SUPERSEDED' | 'REVISION_PENDING';

export interface SourceDocument {
  id: string; // sha256(fileBytes) hex
  fileName: string;
  fileSize: number;
  bytes?: Blob; // the original (still encrypted) PDF
  docKey: string;
  importedAt: string;
  importBatchId: string;
  emailDate?: string;
  emailMessageId?: string;
  emailSubject?: string;
  docType: DocType;
  parserId: string;
  parserVersion: number;
  parseStatus: ParseStatus;
  encrypted: boolean;
  pageCount: number;
  taxInvoiceNo?: string;
  documentNo?: string;
  effectiveDate?: ISODate;
  issueDate?: ISODate;
  accountNoMasked?: string;
  accountType?: string;
  summary?: DocSummary;
  fxNote?: { rate: DecStr; asOf?: ISODate; source: 'BOT_AVG_BUY_TT' };
  validation: ValidationResult;
  status: DocStatus;
  supersededBy?: string;
  voidedBy?: string;
  /** M1: set while a cross-invoice tradeKey collision (V9) awaits a decision; rows are not counted. */
  suspectedDuplicateOf?: string;
  /** M1: user decision on a V9 collision ('KEEP_BOTH' clears it). */
  duplicateResolution?: 'KEEP_BOTH';
  role?: DocRole;
  /** M1: every row the parser produced, kept for audit and for regenerated/revision diffs. */
  parsedRows?: Transaction[];
  rawText?: RawPage[];
}

export interface InvoiceCancellation {
  id: string;
  emailDate: string;
  /** M1: 'UNKNOWN' = a cancel/update notice whose wording we could not read (kept for Review, §15). */
  kind: 'CANCEL_DUPLICATE' | 'REISSUED' | 'UNKNOWN';
  cancelledInvoiceNo?: string;
  cancelledRef?: { sentDate: ISODate; effectiveDate: ISODate };
  duplicateOfInvoiceNo?: string;
  replacementRef?: { sentDate: ISODate; issueDate: ISODate };
  resolvedDocumentId?: string;
  status: 'RESOLVED' | 'UNRESOLVED';
  subject?: string;
}

export interface RawItem {
  str: string;
  x: number;
  y: number; // measured from the top of the page
  w: number;
  h: number;
}
export interface RawPage {
  page: number;
  width?: number;
  height?: number;
  items: RawItem[];
}

export interface DocSummary {
  totalBuyTHB?: DecStr;
  totalSellTHB?: DecStr;
  totalFeeExVatTHB?: DecStr;
  discountTHB?: DecStr;
  totalFeeAfterDiscountExVatTHB?: DecStr;
  totalVatTHB?: DecStr;
  withholdingTaxTHB?: DecStr;
  netCustomerReceivedTHB?: DecStr;
  /** M1: Thai buy notes print "Net Customer Paid" instead of "Received". */
  netCustomerPaidTHB?: DecStr;
}

export type TxType = 'BUY' | 'SEL' | 'REW' | 'EXC' | 'EXP' | 'DIV' | 'WHT' | 'SPLIT' | 'ADJ';

export interface Money2 {
  ccy: DecStr;
  /** null only when the THB line of a two-line cell was missing (logged as a WARN). */
  thb: DecStr | null;
}

export interface OptionInfo {
  underlying: string;
  expiry: ISODate;
  right: 'C' | 'P';
  strike: DecStr;
  occSymbol: string;
}

export interface Transaction {
  id: string;
  dedupeKey: string;
  tradeKey: string;
  documentId: string;
  orderId: string;
  market: 'OFFSHORE' | 'TH';
  instrument: 'STOCK' | 'OPTION';
  option?: OptionInfo;
  tradeDate: ISODate;
  settlementDate: ISODate;
  type: TxType;
  symbol: string;
  exchangeMic?: string;
  units: DecStr;
  unitPrice: DecStr;
  effectivePrice: DecStr;
  currency: Ccy;
  gross: Money2;
  feeInclVat: Money2;
  feeBreakdownTH?: { feeExVat: DecStr; vat: DecStr };
  withholdingTax: Money2;
  total: Money2;
  impliedFx?: DecStr;
  rowWarnings: string[];
  /** M1: why this row is left out of every calculation (spec §4.5 V9/V10). Absent = counted. */
  excludedReason?: 'VOIDED' | 'SUSPECTED_DUPLICATE';
  /** M1: position on the page, for the Review highlight (spec §10.3). */
  source?: { page: number; y: number };
  userNote?: string;
  manualOverride?: boolean;
}

export type CostMethod = 'FIFO' | 'AVERAGE' | 'SPECIFIC_ID';

export interface Settings {
  locale: 'th' | 'en';
  theme: 'light' | 'dark' | 'system';
  maskPII: boolean;
  rememberPdfPassword: 'never' | 'session' | 'encrypted';
  keepRawText: boolean;
  encryptAtRest: boolean;
  costMethod: CostMethod;
  buddhistEra: boolean;
  liveNetworkFeatures: false | 'prices';
}
