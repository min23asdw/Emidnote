/**
 * Synthetic KKP deposit statements (M9) in the layout of the real Dime! Save / FCD ones (English version; the PDF
 * standard font has no Thai). Fake holder, fake account, fake amounts. Coordinates are the real files' (A4, y from
 * the top): table header at 253/264, rows every ~19pt from 287, footer at 786.
 */
import { PDFDocument, StandardFonts, type PDFFont, type PDFPage } from '@cantoo/pdf-lib';

const H = 842;
const SIZE = 8;

export interface KkpRow {
  date: string; // dd/mm/yyyy
  description: string;
  /** Second line of a wrapped description ("Bank"). */
  wrap?: string;
  debit?: string;
  credit?: string;
  balance: string;
  channel?: string;
}

export interface KkpSpec {
  product: 'Dime! Save' | 'Dime! FCD (USD)';
  currency: 'THB' | 'USD';
  period: string; // "01/10/2025 - 05/10/2026"
  accountNo: string;
  outstanding: string;
  rows: KkpRow[];
  /** Rows per page before a page break (the real files hold ~24). */
  perPage?: number;
}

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

function tableHeader(w: Writer, y: number): void {
  w.at('Date', 51, y);
  w.at('Description', 102, y);
  w.at('Debit', 186, y);
  w.at('Credit', 252, y);
  w.at('Outstanding Balance', 306, y);
  w.at('Channel', 403, y);
  w.at('Details', 489, y);
}

function footer(w: Writer, n: number, of: number): void {
  w.at('Remark: Any inaccurate information shall be raised within 7 days', 36, 797, 6);
  w.at(`Page ${n} of ${of}`, 525, 817, 6);
}

function row(w: Writer, r: KkpRow, y: number): void {
  w.at(`${r.date} ${r.description}`, 41, y);
  if (r.debit) w.right(r.debit, 226, y);
  if (r.credit) w.right(r.credit, 296, y);
  // Like the real files, a credit row's balance and channel come as one text run ("2,000.12 PROMPTPAY").
  if (r.credit && r.channel) w.at(`${r.balance} ${r.channel}`, 358, y);
  else {
    w.right(r.balance, 393, y);
    if (r.channel) w.at(r.channel, 405, y);
  }
  if (r.wrap) w.at(r.wrap, 86, y + 17);
}

export async function buildKkpStatement(spec: KkpSpec, opts: { password?: string } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const fixed = new Date('2026-01-01T00:00:00Z');
  doc.setCreationDate(fixed);
  doc.setModificationDate(fixed);
  doc.setProducer('emidnote-fixture');
  const perPage = spec.perPage ?? 22;
  const pageCount = Math.max(1, Math.ceil(spec.rows.length / perPage));
  const writers = Array.from({ length: pageCount }, () => new Writer(doc.addPage([595, H]), font));

  const first = writers[0]!;
  first.at('Statement of Deposit Account', 431, 77, 10);
  first.at('Account Name', 36, 103);
  first.at('Period', 295, 103);
  first.at(spec.period, 452, 103);
  first.at('MR. TEST FIXTURE', 36, 120);
  first.at('Account No.', 295, 120);
  first.at(spec.accountNo, 452, 120);
  first.at('Product Name', 295, 140);
  first.at(spec.product, 452, 140);
  first.at('Currency', 295, 158);
  first.at(spec.currency, 452, 158);
  first.at('Branch', 295, 177);
  first.at('Head office', 452, 177);
  first.at('Balance / Outstanding Balance', 295, 206);
  first.right(spec.outstanding, 560, 206);

  writers.forEach((w, p) => {
    const top = p === 0 ? 264 : 113;
    if (p > 0) w.at('Statement of Deposit Account', 431, 77, 10);
    tableHeader(w, top);
    spec.rows.slice(p * perPage, (p + 1) * perPage).forEach((r, k) => row(w, r, top + 23 + k * 20));
    if (p === pageCount - 1) {
      const n = spec.rows.length - p * perPage;
      w.at('- - - - - - - - - - END OF STATEMENT - - - - - - - - - -', 162, top + 23 + n * 20 + 20);
    }
    footer(w, p + 1, pageCount);
  });

  if (opts.password) doc.encrypt({ userPassword: opts.password, ownerPassword: `${opts.password}-owner` });
  return doc.save({ useObjectStreams: false });
}

/** Dime! Save: top-ups from another bank, KKAPI transfers to the Dime USD account, Thai interest, one exchange. */
export const saveStatement: KkpSpec = {
  product: 'Dime! Save',
  currency: 'THB',
  period: '01/01/2025 - 31/03/2025',
  accountNo: '9990001111',
  outstanding: '1.50',
  rows: [
    { date: '01/01/2025', description: 'Balance Forward', balance: '0.50' },
    {
      date: '06/01/2025',
      description: 'Transfer-in Other',
      wrap: 'Bank',
      credit: '5,000.00',
      balance: '5,000.50',
      channel: 'PROMPTPAY',
    },
    { date: '06/01/2025', description: 'Transfer-out', debit: '3,400.00', balance: '1,600.50', channel: 'KKAPI' },
    { date: '06/01/2025', description: 'Transfer-out', debit: '1,599.00', balance: '1.50', channel: 'KKAPI' },
    {
      date: '01/02/2025',
      description: 'Transfer-in Other',
      wrap: 'Bank',
      credit: '3,400.00',
      balance: '3,401.50',
      channel: 'PROMPTPAY',
    },
    { date: '01/02/2025', description: 'Transfer-out', debit: '3,400.00', balance: '1.50', channel: 'DIME' },
    { date: '31/03/2025', description: 'Interest', credit: '0.25', balance: '1.75', channel: 'DD4400' },
    { date: '31/03/2025', description: 'Bill Payment', debit: '0.25', balance: '1.50', channel: 'DIME' },
  ],
};

/** Dime! FCD: the exchange from Save arrives, then goes to the Dime USD account in two parts. */
export const fcdStatement: KkpSpec = {
  product: 'Dime! FCD (USD)',
  currency: 'USD',
  period: '01/01/2025 - 31/03/2025',
  accountNo: '9990002222',
  outstanding: '0.00',
  rows: [
    { date: '01/01/2025', description: 'Balance Forward', balance: '0.00' },
    { date: '01/02/2025', description: 'Transfer-in', credit: '100.00', balance: '100.00', channel: 'DIME' },
    { date: '03/02/2025', description: 'Transfer-out', debit: '60.00', balance: '40.00', channel: 'DIME' },
    { date: '04/02/2025', description: 'Transfer-out', debit: '40.00', balance: '0.00', channel: 'DIME' },
  ],
};
