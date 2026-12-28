// Data model from spec §3. Money and share units are decimal strings; dates are ISO `YYYY-MM-DD`.
// Additions beyond §3 are marked "M1:" and recorded in DECISIONS.md.

export type DecStr = string;
export type ISODate = string;
export type Ccy = 'USD' | 'THB' | (string & {});

export type DocType =
  | 'OFFSHORE_CONFIRMATION_NOTE'
  | 'TH_CONFIRMATION_NOTE'
  /** KKP Dime! mutual-fund (กองทุนรวม) confirmation note / tax invoice; booked as Thai-market THB rows. */
  | 'MF_CONFIRMATION_NOTE'
  | 'OFFSHORE_MONTHLY_STATEMENT'
  | 'FCD_STATEMENT'
  /** M9: KKP "Statement of Deposit Account" for Dime! Save (THB) or Dime! FCD (USD). */
  | 'DEPOSIT_STATEMENT'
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
  /** M2: the user acknowledged this issue in Review ("the document is right"); it no longer needs a decision. */
  ackAt?: string;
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
  /**
   * CLASSIFIER_VERSION that read this file (absent on files stored before it was recorded = 0). A file with errors from an
   * older classifier is read again from its kept PDF instead of being skipped as a duplicate.
   */
  classifierVersion?: number;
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
  /**
   * M1: every row the parser produced. M2: user edits and added rows are applied here (marked manualOverride),
   * so the ledger and validation always run on one source of rows.
   */
  parsedRows?: Transaction[];
  /** M2: the user voided this document in Review (spec §10.3 A); reconcile sets voidedBy = `manual:{auditId}`. */
  manualVoid?: { auditId: string; keptDocumentId?: string; at: string };
  /** M2: the user picked this copy among documents sharing a taxInvoiceNo (spec §10.3 E). */
  preferredRevision?: boolean;
  /** M2: the user chose to ignore this file; it takes no part in the ledger. */
  ignoredAt?: string;
  /** M2: why a file could not be read (parseStatus 'failed'); its bytes are kept so it can be retried (§10.3 K). */
  failReason?: 'PASSWORD' | 'CORRUPT';
  /** M6: monthly statements only. */
  statement?: StatementSummary;
  /** M9: deposit account statements only. */
  deposit?: DepositStatement;
  rawText?: RawPage[];
  /** What the reader did with this file, with no file content in it: see ParseTrace. */
  trace?: ParseTrace;
}

/** Text with its content removed: digits 9, capitals A, lower case a, Thai ก; punctuation and spaces stay. */
export type Shape = string;

/**
 * A record of how a file was read, safe to send to whoever maintains the parsers: it holds positions, counts, rule
 * names and the *shape* of text (see Shape), never a name, number, amount or fund name from the file. Built while the
 * pages are in hand (src/parsers/trace.ts), so it also answers "what sat next to this label?" later.
 */
export interface ParseTrace {
  v: 1;
  classifier: number;
  /** detect() score of every parser, and the threshold a parser needs to be chosen. */
  scores: Record<string, number>;
  threshold: number;
  chosen: string | null;
  pages: { page: number; items: number; w?: number; h?: number }[];
  /** One entry per label the parser reads. `window` = items it considered for the value; `near` = anything close by. */
  labels: {
    group: 'header' | 'summary';
    name: string;
    hits: number;
    at?: [number, number];
    window: { s: Shape; ok: boolean }[];
    near: { dx: number; dy: number; s: Shape }[];
    found: boolean;
  }[];
  tables: {
    page: number;
    headers: Record<string, boolean>;
    bands?: Record<string, [number, number]>;
    anchors: number;
    rows: number;
  }[];
  /** Per row: its type, the fields that came out empty (none = all read) and the rules that fired on it. */
  rows: { type: string; missing: string[]; issues: string[] }[];
  issues: { rule: string; level: string; row?: number; message: string }[];
}

/**
 * M6: page-1 summary of a Dime offshore monthly statement. `dividendsToDate*` is the gross dividend since the account
 * opened (before US withholding, per the statement's footnote 5), the only dividend figure in Dime's e-mails.
 */
export interface StatementSummary {
  asOf: ISODate;
  dividendsToDateUSD: DecStr;
  dividendsToDateTHB: DecStr;
  /** "1 USD = x THB": the BOT rate the statement uses. */
  fxBot?: DecStr;
  /** M9 (v2): "ยอดเงินคงเหลือในบัญชี / Cash Balance" in USD at the as-of date. */
  cashUSD?: DecStr;
  /** M9 (v2): "มูลค่าเงินลงทุนรวม / Total Balance" in USD (holdings at market + cash). */
  totalUSD?: DecStr;
  /** M9 (v2): the holdings table (pages 3–6), one row per ticker. */
  holdings?: StatementHolding[];
}

/** M9: one row of the monthly statement's holdings table. */
export interface StatementHolding {
  symbol: string;
  shares: DecStr;
  avgCostUSD: DecStr;
  /** Absent when the statement prints none (a stock mid corporate action, found in May 2025). */
  priceUSD?: DecStr;
  marketValueUSD?: DecStr;
}

/** M9: the bank's words for a row, the same in the Thai and English statements. */
export type DepositRowKind =
  | 'TRANSFER_IN_OTHER_BANK'
  | 'TRANSFER_IN'
  | 'TRANSFER_OUT'
  | 'INTEREST'
  | 'BILL_PAYMENT'
  | 'WITHDRAWAL_PURCHASE'
  | 'OTHER';

/** M9: one row of a deposit statement. The "Details" column is not kept (it can name other people). */
export interface DepositRow {
  date: ISODate;
  kind: DepositRowKind;
  /** The description as printed, for rows of kind OTHER. */
  description: string;
  /** Signed: credit > 0, debit < 0. */
  amount: DecStr;
  balance: DecStr;
  /** "KKAPI", "DIME", "PROMPTPAY", "DD4400" … */
  channel?: string;
  page: number;
}

/**
 * M9: a KKP deposit statement, as Dime! Save and Dime! FCD send it. Kept on the document; cash movements are derived
 * from it on every read (never stored), like the monthly statement's dividends. The holder's name is not kept and
 * the account number only masked.
 */
export interface DepositStatement {
  product: 'SAVE' | 'FCD';
  currency: 'THB' | 'USD';
  accountNoMasked: string;
  from: ISODate;
  to: ISODate;
  openingBalance: DecStr;
  closingBalance: DecStr;
  rows: DepositRow[];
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
  /** M2: the sentences the parser relied on (EN + TH, ≤ 500 chars). The full e-mail body is never stored. */
  evidenceText?: string;
  /** M2: the user matched this notice to a document by hand (§10.3 C). */
  manualDocumentId?: string;
  /** M2: documents the user said this notice does NOT cancel (§10.3 B "การจับคู่นี้ผิด"). */
  rejectedDocumentIds?: string[];
  /** M2: the user hid this notice as irrelevant. */
  dismissedAt?: string;
}

export type AuditAction =
  | 'VOID_MANUAL'
  | 'KEEP_BOTH'
  | 'CHOOSE_REVISION'
  | 'MATCH_CANCELLATION'
  | 'UNMATCH'
  | 'DISMISS_CANCELLATION'
  | 'EDIT'
  | 'ADD_ROW'
  | 'DELETE_ROW'
  | 'ACK'
  | 'IGNORE_FILE'
  | 'UNDO';

/** M2 (spec §10.3.6): one user decision in Review, with what it changed, so it can be undone. */
export interface AuditEntry {
  id: string;
  at: string;
  action: AuditAction;
  documentIds: string[];
  cancellationIds?: string[];
  txIds?: string[];
  /** Field values before/after, per record: { docs: { [id]: {field: value} }, cancellations: {...} }. */
  before?: AuditSnapshot;
  after?: AuditSnapshot;
  note?: string;
  undoneAt?: string;
  /** For UNDO entries: the entry that was undone. */
  undoes?: string;
}
export interface AuditSnapshot {
  docs?: Record<string, Record<string, unknown>>;
  cancellations?: Record<string, Record<string, unknown>>;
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
  /** FUND: Thai mutual-fund units (market TH, THB). Their gains are not taxed, like Thai stocks. */
  instrument: 'STOCK' | 'OPTION' | 'FUND';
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
