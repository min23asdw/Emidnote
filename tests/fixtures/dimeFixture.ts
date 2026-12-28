/**
 * Synthetic Dime! confirmation notes (spec §12). Text is placed at the coordinates measured on the real files:
 * ticker/CCY 4pt above the Order ID, MIC/THB 7pt below, 25pt row pitch, header/summary values 4–5pt above their
 * English labels, values sharing a y-line with unrelated left-column text. All data is fake.
 */
import { PDFDocument, StandardFonts, type PDFFont, type PDFPage } from '@cantoo/pdf-lib';

export type Pair = [ccy: string, thb: string];

export interface OsRowSpec {
  orderId: string;
  settle: string; // dd/mm/yyyy
  type: string;
  symbol: string;
  mic?: string; // omitted for option contracts
  units: string;
  price: string;
  gross: Pair;
  fee: Pair;
  wht: Pair;
  total: Pair;
}

export interface OsNoteSpec {
  kind: 'OS';
  taxInvoiceNo: string;
  documentNo: string;
  effective: string;
  issue: string;
  accountNo?: string;
  rows: OsRowSpec[];
  summary: { buy: string; sell: string; feeEx: string; discount?: string; feeAfter?: string; vat: string; wht: string };
  fx: { rate: string; asOf: string };
  /** Changes the bytes (and so the sha256) without changing any text: a "regenerated" copy. */
  producer?: string;
}

export interface ThRowSpec {
  orderNo: string;
  settle: string;
  type: string;
  symbol: string;
  units: string;
  price: string;
  gross: string;
  fee: string;
  vat: string;
  total: string;
}

export interface ThNoteSpec {
  kind: 'TH';
  taxInvoiceNo: string;
  documentNo: string;
  effective: string;
  issue: string;
  rows: ThRowSpec[];
  summary: {
    buy: string;
    sell: string;
    feeEx: string;
    vat: string;
    net: string;
    netLabel: 'Net Customer Paid' | 'Net Customer Received';
  };
  producer?: string;
}

export interface MfRowSpec {
  orderId: string;
  type: 'SUB' | 'RED' | 'SWI' | 'SWO';
  fund: string;
  units: string;
  nav: string;
  amount: string;
  fee: string; // VAT included
}

/** A mutual-fund note (DIMEMF…): Order ID / Fund Name / Units / NAV / Total Amount / fee, and per-order-type totals. */
export interface MfNoteSpec {
  kind: 'MF';
  taxInvoiceNo: string;
  documentNo: string; // "DN 2026…"
  effective: string;
  issue: string;
  rows: MfRowSpec[];
  summary: { sub: string; swi: string; red: string; swo: string; feeEx: string; vat: string };
  producer?: string;
}

export type NoteSpec = OsNoteSpec | ThNoteSpec | MfNoteSpec;

const H = 842;
const SIZE = 5.5;
const FIRST_PAGE_ROWS = 16;
const NEXT_PAGE_ROWS = 26;

class Writer {
  constructor(
    private readonly page: PDFPage,
    private readonly font: PDFFont,
  ) {}
  at(text: string, x: number, yTop: number, size = SIZE): void {
    this.page.drawText(text, { x, y: H - yTop, size, font: this.font });
  }
  right(text: string, rightEdge: number, yTop: number, size = SIZE): void {
    this.at(text, rightEdge - this.font.widthOfTextAtSize(text, size), yTop, size);
  }
}

function header(
  w: Writer,
  s: {
    taxInvoiceNo: string;
    documentNo: string;
    effective: string;
    issue: string;
    accountType: string;
    accountNo: string;
    th: boolean;
  },
): void {
  w.at('Confirmation Note / Receipt / Tax Invoice', 16, 113, 8);
  w.at('[th] account type', 247, 165, 6);
  w.at(s.accountType, 313, 168, 6);
  w.at('Account Type', 247, 173, 6);
  w.at('[th] no', 409, 165, 6);
  w.at(s.documentNo, 509, 168, 6);
  w.at('No.', 409, 173, 6);
  w.at('Mr. Test System', 37, 181, 7); // fake customer block (spec §12)
  w.at('[th] account no', 247, 204, 6);
  w.at(s.accountNo, 338, 208, 6);
  w.at('[th] tax invoice no', 409, 204, 6);
  w.at(s.taxInvoiceNo, 494, 208, 6);
  w.at('Account No.', 247, 212, 6);
  w.at('Tax Invoice No.', 409, 212, 6);
  w.at(s.th ? '[th] trade date' : '[th] effective date', 247, 244, 6);
  w.at(s.effective, 342, 248, 6);
  w.at(s.issue, 530, 248, 6);
  w.at('Effective Date', 247, 252, 6);
  w.at('Issue Date', 409, 252, 6);
}

function footer(w: Writer, n: number, of: number): void {
  w.at('Mr. Test System', 26, 801, 6);
  w.at('Page', 515, 804, 6);
  w.at(`${n} /`, 554, 804, 6);
  w.at(String(of), 562, 804, 6);
}

function osTableHeader(w: Writer, dy: number): void {
  w.at('Unit Price', 295, 332 + dy);
  w.at('Currency', 342, 332 + dy);
  w.at('Gross Amount', 383, 332 + dy);
  w.at('Total Amount', 535, 333 + dy);
  w.at('Fee Include Vat', 434, 335 + dy);
  w.at('Withholding Tax', 483, 335 + dy);
  w.at('Order ID', 33, 344 + dy);
  w.at('Securities', 188, 345 + dy);
  w.at('Unit', 250, 345 + dy);
  w.at('Settlement Date', 72, 348 + dy);
  w.at('Transaction Type', 123, 348 + dy);
  w.at('[Exchange]', 186, 352 + dy);
  for (const x of [395, 447, 497, 546]) w.at('CCY', x, 355 + dy);
  w.at('CCY', 303, 358 + dy);
  w.at('CCY', 348, 358 + dy);
  for (const x of [406, 458, 557]) w.at('1', x, 358 + dy); // footnote digits that must not be read as data
  w.at('1', 510, 360 + dy);
  for (const x of [394, 447, 497, 545]) w.at('THB', x, 364 + dy);
}

function osRow(w: Writer, r: OsRowSpec, y: number): void {
  const option = !r.mic;
  if (option) w.at(r.symbol, 170, y);
  else {
    w.at(r.symbol, 194, y - 4);
    w.at(`[${r.mic}]`, 192, y + 7);
  }
  w.at(r.orderId, 34, y);
  w.at(r.settle, 77, y);
  w.at(r.type, 138, y);
  w.right(r.units, 279, y);
  w.right(r.price, 332, y);
  w.at('USD', 351, y);
  const cols: [Pair, number][] = [
    [r.gross, 426],
    [r.fee, 476],
    [r.wht, 524],
    [r.total, 573],
  ];
  for (const [[ccy, thb], right] of cols) {
    w.right(ccy, right, y - 4);
    w.right(thb, right, y + 7);
  }
}

function osSummary(w: Writer, s: OsNoteSpec): void {
  const lines: [string, string][] = [
    ['Total Buy', s.summary.buy],
    ['Total Sell', s.summary.sell],
    ['Total Fee (Exclude VAT)', s.summary.feeEx],
    ...(s.summary.discount !== undefined ? ([['Discount', s.summary.discount]] as [string, string][]) : []),
    ...(s.summary.feeAfter !== undefined
      ? ([['Total Fee After Discount', s.summary.feeAfter]] as [string, string][])
      : []),
    ['Total Vat', s.summary.vat],
    ['Withholding Tax', s.summary.wht],
  ];
  lines.forEach(([label, value], i) => {
    const y = 48 + i * 33;
    w.at('[th] ' + label.toLowerCase(), 369, y - 8, 6);
    w.right(value, 570, y - 5, 7);
    w.at(`${i + 1}. Other fee paragraph that shares a line with the value 0.01 USD`, 40, y - 5, 6);
    w.at(label, 370, y, 6);
  });
  w.at('Vat calculates based on Foreign Exchange Average Buying Rates Transfer of BOT as of', 38, 365, 6);
  w.at(s.fx.asOf, 264, 365, 6);
  w.at('THB/USD =', 37, 374, 6);
  w.at(s.fx.rate, 69, 374, 6);
  w.at('Client receipt/payment by Offshore Account', 38, 393, 6);
  w.at('BUY', 38, 447, 6);
  w.at('Buy', 55, 447, 6);
  w.at('SEL', 38, 456, 6);
  w.at('Sell', 55, 456, 6);
  w.at('The above transaction is a transaction that KKP Dime Securities Company Limited has processed.', 19, 621, 6);
}

function thTableHeader(w: Writer): void {
  for (const [label, x] of [
    ['Order No.', 35],
    ['Transaction Type', 122],
    ['Securities', 179],
    ['Units', 237],
    ['Price/Share', 285],
    ['Gross Amount', 349],
    ['Fee*', 423],
    ['VAT', 471],
    ['Total Amount', 523],
  ] as const) {
    w.at(label, x, 334);
  }
  w.at('Settlement Date', 77, 338);
}

function thRow(w: Writer, r: ThRowSpec, y: number): void {
  w.at(r.orderNo, 27, y);
  w.at(r.settle, 81, y);
  w.at(r.type, 137, y);
  w.at(r.symbol, 186, y);
  // Right edges measured on the real Thai notes.
  w.right(r.units, 266, y);
  w.right(r.price, 321, y);
  w.right(r.gross, 400, y);
  w.right(r.fee, 447, y);
  w.right(r.vat, 494, y);
  w.right(r.total, 572, y);
}

function mfTableHeader(w: Writer): void {
  // Header text and right edges measured on a real fund note (the fee header sits 3pt lower than the rest).
  for (const [label, x, y] of [
    ['Order ID', 45, 334],
    ['Transaction Type', 113, 334],
    ['Fund Name', 201, 334],
    ['Units', 290, 334],
    ['NAV/Unit', 366, 334],
    ['Total Amount', 441, 334],
    ['Fee Include Vat', 518, 337],
  ] as const) {
    w.at(label, x, y);
  }
}

function mfRow(w: Writer, r: MfRowSpec, y: number): void {
  w.at(r.orderId, 31, y);
  w.at(r.type, 128, y);
  w.at(r.fund, 194, y);
  w.right(r.units, 334, y + 0.7);
  w.right(r.nav, 415, y);
  w.right(r.amount, 493, y);
  w.right(r.fee, 574, y);
}

function mfSummary(w: Writer, s: MfNoteSpec): void {
  const lines: [string, string, number][] = [
    ['Total Subscription', s.summary.sub, 43.7],
    ['Total Switch in', s.summary.swi, 65.7],
    ['Total Redemption', s.summary.red, 86.7],
    ['Total Switch out', s.summary.swo, 107.7],
    ['Total Fee (Exclude VAT)', s.summary.feeEx, 128.7],
    ['Total Vat', s.summary.vat, 149.7],
    ['Brokerage Expense paid to Fund', '0.00', 176.7],
  ];
  for (const [label, value, y] of lines) {
    w.right(value, 568, y - 5.5, 6);
    w.at(label, 369, y, 6);
  }
  for (const [code, y] of [
    ['SUB', 71.7],
    ['RED', 81.2],
    ['SWI', 90.7],
    ['SWO', 100.2],
  ] as const)
    w.at(code, 36, y, 6);
  w.at('The above transaction is a transaction that KKP Dime Securities Company Limited has processed.', 28, 238.7, 6);
}

function thSummary(w: Writer, s: ThNoteSpec): void {
  const lines: [string, string, number][] = [
    ['Total Buy', s.summary.buy, 50],
    ['Total Sell', s.summary.sell, 88],
    ['Total Fee (Exclude VAT)', s.summary.feeEx, 126],
    ['Total Vat', s.summary.vat, 164],
    [s.summary.netLabel, s.summary.net, 201],
  ];
  for (const [label, value, y] of lines) {
    w.right(value, 570, y - 5, 7);
    w.at(label, 369, y, 6);
  }
  w.at('The above transaction is a transaction that KKP Dime Securities Company Limited has processed.', 21, 290, 6);
}

/**
 * A terms/disclaimer page like the real notes carry: invented text, but the same trap. It has standalone 4+ digit
 * numbers (years, phone-like, reference numbers) at x positions away from the Order ID column. A parser that treats
 * any such number on a header-less page as an order id raises false warnings on every normal note.
 */
function termsPage(w: Writer): void {
  w.at('Terms and Conditions (sample text for tests)', 36, 90, 8);
  const lines: [string, number, number][] = [
    ['This confirmation is issued under the 2024 customer agreement, revised 2025.', 36, 130],
    ['Call the sample service desk on', 36, 160],
    ['0212345678', 167, 160],
    ['or quote reference', 181, 175],
    ['20250601123', 264, 175],
    ['Complaints must be filed within 30 days; policy version 2023 applies.', 36, 205],
    ['Ref no.', 36, 235],
    ['123456789', 295, 235],
    ['Licence', 181, 250],
    ['1999', 264, 250],
    ['Hotline', 167, 265],
    ['021234567', 295, 265],
  ];
  for (const [text, x, y] of lines) w.at(text, x, y, 6);
}

export interface BuildOptions {
  /** Encrypt with this user password (AES, like Dime's). */
  password?: string;
}

/** Build one confirmation note PDF. Deterministic for a given spec. */
export async function buildNote(spec: NoteSpec, opts: BuildOptions = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const fixed = new Date('2026-01-01T00:00:00Z');
  doc.setCreationDate(fixed);
  doc.setModificationDate(fixed);
  doc.setProducer(spec.producer ?? 'emidnote-fixture');

  const bodyPages =
    spec.kind === 'OS'
      ? 1 +
        (spec.rows.length > FIRST_PAGE_ROWS ? Math.ceil((spec.rows.length - FIRST_PAGE_ROWS) / NEXT_PAGE_ROWS) : 0) +
        1
      : 2;
  const pageCount = bodyPages + 1; // plus the terms page
  const pages = Array.from({ length: pageCount }, () => doc.addPage([595, H]));
  const writers = pages.map((p) => new Writer(p, font));

  header(writers[0]!, {
    taxInvoiceNo: spec.taxInvoiceNo,
    documentNo: spec.documentNo,
    effective: spec.effective,
    issue: spec.issue,
    accountType: spec.kind === 'OS' ? 'Limited Margin Account' : spec.kind === 'MF' ? 'Mutual Fund' : 'Cash Balance',
    accountNo:
      spec.kind === 'OS' ? (spec.accountNo ?? '80000000123') : spec.kind === 'MF' ? '900000000012345' : '93000123',
    th: spec.kind === 'TH',
  });

  if (spec.kind === 'OS') {
    let i = 0;
    for (let p = 0; p < pageCount - 2; p++) {
      const first = p === 0;
      const dy = first ? 0 : -255;
      osTableHeader(writers[p]!, dy);
      const capacity = first ? FIRST_PAGE_ROWS : NEXT_PAGE_ROWS;
      for (let k = 0; k < capacity && i < spec.rows.length; k++, i++)
        osRow(writers[p]!, spec.rows[i]!, (first ? 385 : 130) + k * 25);
    }
    osSummary(writers[pageCount - 2]!, spec);
  } else if (spec.kind === 'MF') {
    mfTableHeader(writers[0]!);
    spec.rows.forEach((r, k) => mfRow(writers[0]!, r, 363 + k * 25));
    mfSummary(writers[1]!, spec);
  } else {
    thTableHeader(writers[0]!);
    spec.rows.forEach((r, k) => thRow(writers[0]!, r, 365 + k * 25));
    thSummary(writers[1]!, spec);
  }
  termsPage(writers[pageCount - 1]!);
  writers.forEach((w, n) => footer(w, n + 1, pageCount));

  if (opts.password) doc.encrypt({ userPassword: opts.password, ownerPassword: `${opts.password}-owner` });
  return doc.save({ useObjectStreams: false });
}

/** A PDF that is not from Dime at all. */
export async function buildForeignPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([595, H]).drawText('Quarterly newsletter: nothing to see here', { x: 50, y: 700, size: 12, font });
  return doc.save();
}
