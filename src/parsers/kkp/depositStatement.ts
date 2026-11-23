import type { DepositRow, DepositRowKind, DepositStatement, RawItem, RawPage, ValidationIssue } from '@/domain/types';
import { parseDmy as iso } from '../dates';
import { groupLines, pageText } from '../geometry';
import { Decimal, stripGrouping as num } from '../numbers';
import type { DocParser, ParseResult } from '../types';
import { DEPOSIT_PARSER_VERSION } from '../versions';

/**
 * M9 (spec §4.8 "Dime! FCD statement"): KKP's "รายการเดินบัญชีเงินฝาก / Statement of Deposit Account", which the
 * Dime app e-mails for Dime! Save (THB) and Dime! FCD (USD), in Thai or English. One layout for all four:
 *
 *   header   Period dd/mm/yyyy - dd/mm/yyyy · Account No. · Product Name · Currency · Outstanding Balance
 *   table    Date | Description | Debit | Credit | Outstanding Balance | Channel | Details
 *
 * A row is a line starting with a date; a description that wraps ("Transfer-in Other" / "Bank") continues on the next
 * line. pdf.js often joins the balance and the channel into one item ("2,000.12 PROMPTPAY"), so cells are read as
 * tokens. Whether an amount is a debit or a credit comes from the running balance (prev ± amount = balance), not
 * from its x position; x is only the fallback, and a row that fits neither is reported.
 */

export const DEPOSIT_PARSER_ID = 'kkp.deposit.statement';

const TITLE = /Statement of Deposit Account/;
const DATE_HEAD = /^(\d{2}\/\d{2}\/\d{4})(?:\s+(.*))?$/;
const MONEY = /^\d{1,3}(,\d{3})*\.\d{2}$/;
const CHANNEL = /^[A-Z][A-Z0-9]{2,}$/;
const PERIOD = /(\d{2}\/\d{2}\/\d{4})\s*-\s*(\d{2}\/\d{2}\/\d{4})/;
/** Left edge of the Credit column's numbers; debits end before it (header "Debit" ≈ 186, "Credit" ≈ 252). */
const CREDIT_MIN_X = 245;
/** Description cells (and their wrapped second line) sit left of the Debit column. */
const DESCRIPTION_MAX_X = 160;
const FOOTER = /^(หมายเหตุ|Remark:|\*สำหรับ|\*สําหรับ|A cheque|Page \d|P-S\d)/;
const END = /END OF STATEMENT/;

/** SARA AM is printed as NIKHAHIT + SARA AA ("ชําระ"); compare the composed form. */
const thai = (s: string) => s.replace(/ํา/g, 'ำ');
const squash = (s: string) => thai(s).toLowerCase().replace(/\s+/g, '');

const KINDS: [RegExp, DepositRowKind][] = [
  [/^(transfer-inotherbank|รับเงินโอนจากต่างธนาคาร)$/, 'TRANSFER_IN_OTHER_BANK'],
  [/^(transfer-in|รับเงินโอน)$/, 'TRANSFER_IN'],
  [/^(transfer-out|โอนเงิน)$/, 'TRANSFER_OUT'],
  [/^(interest|ดอกเบี้ย)$/, 'INTEREST'],
  [/^(billpayment|ชำระเงิน)$/, 'BILL_PAYMENT'],
  [/^(withdrawal\/purchase|ถอนเงิน\/ชำระเงิน)$/, 'WITHDRAWAL_PURCHASE'],
];
const OPENING = /^(balanceforward|ยอดยกมา)$/;

export function rowKind(description: string): DepositRowKind {
  const d = squash(description);
  return KINDS.find(([re]) => re.test(d))?.[1] ?? 'OTHER';
}

interface Token {
  s: string;
  x: number;
}

/** Split items into whitespace tokens, each with an x estimated from its position inside the item. */
function tokens(items: readonly RawItem[]): Token[] {
  return items.flatMap((it) => {
    const per = it.str.length ? it.w / it.str.length : 0;
    const out: Token[] = [];
    const re = /\S+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(it.str))) out.push({ s: m[0], x: it.x + m.index * per });
    return out;
  });
}

interface StatementHeader {
  from?: string;
  to?: string;
  product?: DepositStatement['product'];
  currency?: DepositStatement['currency'];
  accountNoMasked: string;
  closing?: string;
}

function header(pages: readonly RawPage[]): StatementHeader {
  const text = pageText(pages.slice(0, 1));
  const period = PERIOD.exec(text);
  const product = /Dime!\s*FCD/.test(text) ? 'FCD' : /Dime!\s*Save/.test(text) ? 'SAVE' : undefined;
  const first = pages[0]?.items ?? [];
  const accountLabel = first.find((i) => /Account No\./.test(i.str));
  const account = accountLabel
    ? first.find((i) => Math.abs(i.y - accountLabel.y) < 2 && /^\d{6,}$/.test(i.str.trim()))
    : undefined;
  const balanceLabel = first.find((i) => /Outstanding Balance/.test(i.str) && !/^Outstanding/.test(i.str));
  const closing = balanceLabel
    ? first.find((i) => Math.abs(i.y - balanceLabel.y) < 2 && MONEY.test(i.str.trim()))
    : undefined;
  const digits = account?.str.trim() ?? '';
  return {
    from: period ? iso(period[1]!) : undefined,
    to: period ? iso(period[2]!) : undefined,
    product,
    currency: product === 'FCD' ? 'USD' : product === 'SAVE' ? 'THB' : undefined,
    accountNoMasked: digits ? `${'x'.repeat(Math.max(0, digits.length - 4))}${digits.slice(-4)}` : '',
    closing: closing ? num(closing.str.trim()) : undefined,
  };
}

interface RawRow {
  date: string;
  description: string;
  numbers: Token[];
  channel?: string;
  page: number;
}

/** Table lines of one page: below the English column header, above the footer. */
function rawRows(page: RawPage): { rows: RawRow[]; ended: boolean; headed: boolean } {
  const lines = groupLines(page.items);
  const head = lines.find((l) => l.items.some((i) => i.str === 'Debit') && l.items.some((i) => i.str === 'Credit'));
  if (!head) return { rows: [], ended: false, headed: false };
  const rows: RawRow[] = [];
  let ended = false;
  for (const line of lines.filter((l) => l.y > head.y)) {
    const text = line.items.map((i) => i.str).join(' ');
    if (END.test(text)) {
      ended = true;
      break;
    }
    if (FOOTER.test(line.items[0]?.str ?? '')) break;
    const toks = tokens(line.items);
    const start = DATE_HEAD.exec(line.items[0]?.str ?? '');
    if (!start) {
      // A wrapped description ("Bank" / "ธนาคาร") under the previous row.
      const prev = rows[rows.length - 1];
      const words = toks.filter((t) => t.x < DESCRIPTION_MAX_X).map((t) => t.s);
      if (prev && words.length) prev.description = `${prev.description} ${words.join(' ')}`.trim();
      continue;
    }
    const rest = toks.slice(1);
    const descr = rest.filter((t) => t.x < DESCRIPTION_MAX_X && !MONEY.test(t.s)).map((t) => t.s);
    const numbers = rest.filter((t) => MONEY.test(t.s));
    const channel = rest.find((t) => t.x >= CREDIT_MIN_X && CHANNEL.test(t.s))?.s;
    rows.push({
      date: start[1]!,
      description: descr.join(' '),
      numbers,
      page: page.page,
      ...(channel ? { channel } : {}),
    });
  }
  return { rows, ended, headed: true };
}

/** Pure: pages → statement (or why not). */
export function readDepositStatement(pages: readonly RawPage[]): {
  deposit?: DepositStatement;
  issues: ValidationIssue[];
} {
  const issues: ValidationIssue[] = [];
  const h = header(pages);
  if (!h.product || !h.from || !h.to || !h.currency) {
    return {
      issues: [{ rule: 'P1', level: 'ERROR', message: 'deposit statement header (product / period) not found' }],
    };
  }
  let ended = false;
  let headed = false;
  const raw: RawRow[] = [];
  for (const p of pages) {
    const r = rawRows(p);
    raw.push(...r.rows);
    ended ||= r.ended;
    headed ||= r.headed;
  }
  // Without the "Debit"/"Credit" header no row can be placed: fail loudly rather than store an empty statement.
  if (!headed) {
    return {
      issues: [{ rule: 'P1', level: 'ERROR', message: 'deposit statement table header (Debit / Credit) not found' }],
    };
  }
  if (!ended) issues.push({ rule: 'P3', level: 'WARN', message: 'END OF STATEMENT not found: pages may be missing' });

  let opening: Decimal | null = null;
  let prev: Decimal | null = null;
  const rows: DepositRow[] = [];
  for (const [i, r] of raw.entries()) {
    const date = iso(r.date);
    const balanceTok = r.numbers[r.numbers.length - 1];
    if (!date || !balanceTok) {
      issues.push({ rule: 'P2', level: 'ERROR', message: 'unreadable statement row', rowIdx: i });
      continue;
    }
    const balance = new Decimal(num(balanceTok.s));
    if (OPENING.test(squash(r.description)) && r.numbers.length === 1) {
      opening ??= balance;
      prev = balance;
      continue;
    }
    const amountTok = r.numbers.length >= 2 ? r.numbers[0] : undefined;
    if (!amountTok) {
      issues.push({ rule: 'P2', level: 'ERROR', message: 'statement row without an amount', rowIdx: i });
      continue;
    }
    const amount = new Decimal(num(amountTok.s));
    let signed: Decimal;
    if (prev && prev.minus(amount).eq(balance)) signed = amount.neg();
    else if (prev && prev.plus(amount).eq(balance)) signed = amount;
    else {
      signed = amountTok.x < CREDIT_MIN_X ? amount.neg() : amount;
      issues.push({
        rule: 'V2',
        level: 'WARN',
        message: 'running balance does not follow from the previous row',
        rowIdx: rows.length,
        details: { date, balance: balance.toFixed(2), ...(prev ? { previous: prev.toFixed(2) } : {}) },
      });
    }
    opening ??= balance.minus(signed);
    prev = balance;
    rows.push({
      date,
      kind: rowKind(r.description),
      description: r.description,
      amount: signed.toFixed(2),
      balance: balance.toFixed(2),
      ...(r.channel ? { channel: r.channel } : {}),
      page: r.page,
    });
  }

  const last = prev;
  const closing = h.closing ? new Decimal(h.closing) : last;
  if (h.closing && last && !last.eq(h.closing)) {
    issues.push({
      rule: 'V3',
      level: 'WARN',
      message: 'outstanding balance differs from the last row',
      details: { header: h.closing, lastRow: last.toFixed(2) },
    });
  }
  return {
    deposit: {
      product: h.product,
      currency: h.currency,
      accountNoMasked: h.accountNoMasked,
      from: h.from,
      to: h.to,
      openingBalance: (opening ?? new Decimal(0)).toFixed(2),
      closingBalance: (closing ?? new Decimal(0)).toFixed(2),
      rows,
    },
    issues,
  };
}

export const depositStatementParser: DocParser = {
  id: DEPOSIT_PARSER_ID,
  version: DEPOSIT_PARSER_VERSION,
  docType: 'DEPOSIT_STATEMENT',
  detect: (pages) => {
    const text = pageText(pages.slice(0, 1));
    if (!TITLE.test(text)) return 0;
    return /Dime!\s*(Save|FCD)/.test(text) ? 0.95 : 0.7;
  },
  parse: (pages): ParseResult => {
    const { deposit, issues } = readDepositStatement(pages);
    return {
      docType: 'DEPOSIT_STATEMENT',
      parserId: `${DEPOSIT_PARSER_ID}@${DEPOSIT_PARSER_VERSION}`,
      parserVersion: DEPOSIT_PARSER_VERSION,
      pageCount: pages.length,
      header: deposit
        ? {
            effectiveDate: deposit.to,
            accountNoMasked: deposit.accountNoMasked,
            accountType: `Dime! ${deposit.product}`,
          }
        : {},
      rows: [],
      issues,
      ...(deposit ? { deposit } : {}),
    };
  },
};
