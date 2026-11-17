import { describe, expect, it } from 'vitest';
import { depositStatementParser, readDepositStatement, rowKind } from '@/parsers/kkp/depositStatement';
import type { RawItem, RawPage } from '@/domain/types';

/**
 * Synthetic statement pages built straight from positioned items (no PDF), so every edge is explicit.
 * Column geometry the parser relies on: description x < 160, Debit amounts x < 245, Credit amounts and channel x >= 245.
 */
const it1 = (str: string, x: number, y: number, w = str.length * 5): RawItem => ({ str, x, y, w, h: 8 });
type Cell = [str: string, x: number];
const line = (y: number, cells: Cell[]): RawItem[] => cells.map(([s, x]) => it1(s, x, y));

interface HeadOpts {
  product?: string;
  period?: string;
  account?: string;
  accountY?: number;
  closing?: string;
  title?: boolean;
}
function head(o: HeadOpts = {}): RawItem[] {
  const { product = 'Dime! FCD', period = '01/01/2025 - 31/03/2025', account = '1234567890', closing } = o;
  return [
    ...(o.title === false ? [] : [it1('Statement of Deposit Account', 20, 5)]),
    it1(product, 20, 10),
    it1(period, 20, 20),
    it1('Account No.', 20, 30),
    ...(account ? [it1(account, 100, o.accountY ?? 30)] : []),
    ...(closing ? [it1('ยอดคงเหลือ Outstanding Balance', 20, 40), it1(closing, 200, 40)] : []),
  ];
}
const tableHead = (y = 100): RawItem[] => line(y, [['Debit', 186], ['Credit', 252]]);
const end = (y: number): RawItem[] => [it1('END OF STATEMENT', 100, y)];

const FWD = (y: number, bal: string, d = '01/01/2025'): RawItem[] =>
  line(y, [[d, 20], ['Balance Forward', 60], [bal, 300]]);
const DEBIT = (y: number, d: string, desc: string, amt: string, bal: string, ch?: string): RawItem[] =>
  line(y, [[d, 20], [desc, 60], [amt, 190], [bal, 300], ...(ch ? ([[ch, 350]] as Cell[]) : [])]);
const CREDIT = (y: number, d: string, desc: string, amt: string, bal: string, ch?: string): RawItem[] =>
  line(y, [[d, 20], [desc, 60], [amt, 260], [bal, 310], ...(ch ? ([[ch, 370]] as Cell[]) : [])]);

const page = (n: number, ...parts: RawItem[][]): RawPage => ({ page: n, items: parts.flat() });
const one = (rows: RawItem[][], o: HeadOpts = {}, withEnd = true) =>
  readDepositStatement([page(1, head(o), tableHead(), ...rows, ...(withEnd ? [end(400)] : []))]);

describe('deposit statement header', () => {
  it('reads product, currency, period, masked account and the closing balance', () => {
    const { deposit, issues } = one([FWD(110, '1,000.00')], { closing: '1,000.00' });
    expect(issues).toEqual([]);
    expect(deposit).toMatchObject({
      product: 'FCD',
      currency: 'USD',
      accountNoMasked: 'xxxxxx7890',
      from: '2025-01-01',
      to: '2025-03-31',
      openingBalance: '1000.00',
      closingBalance: '1000.00',
      rows: [],
    });
  });

  it('Dime! Save is THB; "Dime!FCD" without a space still counts', () => {
    expect(one([], { product: 'Dime! Save' }).deposit).toMatchObject({ product: 'SAVE', currency: 'THB' });
    expect(one([], { product: 'Dime!FCD' }).deposit).toMatchObject({ product: 'FCD', currency: 'USD' });
  });

  it('converts Buddhist-era years (> 2400, same rule as dates.ts) to Gregorian and leaves Gregorian ones alone', () => {
    expect(one([], { period: '01/01/2568 - 31/03/2568' }).deposit).toMatchObject({ from: '2025-01-01', to: '2025-03-31' });
    expect(one([], { period: '05/02/2400 - 06/02/2401' }).deposit).toMatchObject({ from: '2400-02-05', to: '1858-02-06' });
  });

  it('accepts the period with or without spaces around the dash', () => {
    expect(one([], { period: '01/01/2025-31/01/2025' }).deposit).toMatchObject({ from: '2025-01-01', to: '2025-01-31' });
  });

  it('masks all but the last 4 digits; a 6-digit number is the shortest accepted', () => {
    expect(one([], { account: '123456' }).deposit!.accountNoMasked).toBe('xx3456');
    expect(one([], { account: '12345' }).deposit!.accountNoMasked).toBe('');
    expect(one([], { account: '12345678901234' }).deposit!.accountNoMasked).toBe('xxxxxxxxxx1234');
  });

  it('only takes the account number from the same line as its label (|dy| < 2)', () => {
    expect(one([], { accountY: 31.9 }).deposit!.accountNoMasked).toBe('xxxxxx7890');
    expect(one([], { accountY: 32 }).deposit!.accountNoMasked).toBe('');
  });

  it('does not take the header "Outstanding Balance" label itself as the closing line', () => {
    // a label that starts with "Outstanding" is the table column title, not the summary line
    const items = [...head(), it1('Outstanding Balance', 20, 50), it1('9.99', 200, 50), tableHead(), end(400)].flat();
    const { deposit, issues } = readDepositStatement([{ page: 1, items }]);
    expect(issues).toEqual([]);
    expect(deposit!.closingBalance).toBe('0.00');
  });

  it.each([
    ['no product', { product: 'Something else' }],
    ['no period', { period: 'Jan - Mar' }],
  ])('rejects a header with %s as P1 and returns no statement', (_n, o) => {
    const r = one([FWD(110, '1.00')], o);
    expect(r.deposit).toBeUndefined();
    expect(r.issues).toEqual([
      { rule: 'P1', level: 'ERROR', message: 'deposit statement header (product / period) not found' },
    ]);
  });

  it('rejects an empty document and a period with an impossible shape', () => {
    expect(readDepositStatement([]).deposit).toBeUndefined();
    expect(one([], { period: '1/1/2025 - 31/3/2025' }).issues[0]).toMatchObject({ rule: 'P1' });
  });
});

describe('deposit statement rows', () => {
  it('derives debit/credit from the running balance, not from the column', () => {
    // 1,000.00 -> credit 500.00 -> 1,500.00 -> debit 50.00 -> 1,450.00
    const { deposit, issues } = one([
      FWD(110, '1,000.00'),
      CREDIT(120, '06/01/2568', 'Transfer-in', '500.00', '1,500.00', 'PROMPTPAY'),
      DEBIT(130, '07/01/2568', 'Transfer-out', '50.00', '1,450.00', 'KKAPI'),
    ]);
    expect(issues).toEqual([]);
    expect(deposit!.openingBalance).toBe('1000.00');
    expect(deposit!.rows).toEqual([
      { date: '2025-01-06', kind: 'TRANSFER_IN', description: 'Transfer-in', amount: '500.00', balance: '1500.00', channel: 'PROMPTPAY', page: 1 },
      { date: '2025-01-07', kind: 'TRANSFER_OUT', description: 'Transfer-out', amount: '-50.00', balance: '1450.00', channel: 'KKAPI', page: 1 },
    ]);
    expect(deposit!.closingBalance).toBe('1450.00');
  });

  it('the balance wins over the column: an amount printed in the credit column that lowers the balance is a debit', () => {
    const { deposit, issues } = one([FWD(110, '100.00'), CREDIT(120, '06/01/2025', 'Interest', '30.00', '70.00')]);
    expect(issues).toEqual([]);
    expect(deposit!.rows[0]!.amount).toBe('-30.00');
  });

  it('with no opening row, the first row falls back to the column, reports V2 and back-computes the opening', () => {
    const debit = one([DEBIT(110, '06/01/2025', 'Transfer-out', '100.00', '900.00')]);
    expect(debit.deposit!.rows[0]!.amount).toBe('-100.00');
    expect(debit.deposit!.openingBalance).toBe('1000.00');
    expect(debit.issues).toEqual([
      {
        rule: 'V2',
        level: 'WARN',
        message: 'running balance does not follow from the previous row',
        rowIdx: 0,
        details: { date: '2025-01-06', balance: '900.00' },
      },
    ]);
    const credit = one([CREDIT(110, '06/01/2025', 'Transfer-in', '100.00', '900.00')]);
    expect(credit.deposit!.rows[0]!.amount).toBe('100.00');
    expect(credit.deposit!.openingBalance).toBe('800.00');
  });

  it('a column boundary at x = 245: left of it is a debit, from it on a credit (fallback only)', () => {
    const at = (x: number) =>
      one([line(110, [['06/01/2025', 20], ['Interest', 60], ['10.00', x], ['500.00', 300]])]).deposit!.rows[0]!.amount;
    expect(at(244.9)).toBe('-10.00');
    expect(at(245)).toBe('10.00');
  });

  it('a balance that does not follow reports V2 with the previous balance and keeps going from the new one', () => {
    const { deposit, issues } = one([
      FWD(110, '1,000.00'),
      CREDIT(120, '06/01/2025', 'Interest', '5.00', '50.00'), // 1,000 + 5 != 50
      DEBIT(130, '07/01/2025', 'Bill Payment', '10.00', '40.00'), // follows from 50
    ]);
    expect(issues).toEqual([
      {
        rule: 'V2',
        level: 'WARN',
        message: 'running balance does not follow from the previous row',
        rowIdx: 0,
        details: { date: '2025-01-06', balance: '50.00', previous: '1000.00' },
      },
    ]);
    expect(deposit!.rows.map((r) => [r.amount, r.balance])).toEqual([
      ['5.00', '50.00'],
      ['-10.00', '40.00'],
    ]);
    expect(deposit!.openingBalance).toBe('1000.00');
  });

  it('the first Balance Forward sets the opening balance; a later one only moves the running balance', () => {
    const { deposit, issues } = one([
      FWD(110, '100.00'),
      FWD(120, '200.00', '15/01/2025'),
      CREDIT(130, '16/01/2025', 'Interest', '50.00', '250.00'),
    ]);
    expect(issues).toEqual([]);
    expect(deposit!.openingBalance).toBe('100.00');
    expect(deposit!.rows[0]).toMatchObject({ amount: '50.00', balance: '250.00' });
  });

  it('recognises the Thai opening row', () => {
    const rows = [line(110, [['01/01/2025', 20], ['ยอดยกมา', 60], ['75.25', 300]])];
    expect(one(rows).deposit!.openingBalance).toBe('75.25');
  });

  it('a row with a date but no numbers is an unreadable P2 error (raw row index) and is not kept', () => {
    const { deposit, issues } = one([
      FWD(110, '10.00'),
      line(120, [['06/01/2025', 20], ['Transfer-in', 60]]),
      CREDIT(130, '07/01/2025', 'Interest', '1.00', '11.00'),
    ]);
    expect(issues).toEqual([{ rule: 'P2', level: 'ERROR', message: 'unreadable statement row', rowIdx: 1 }]);
    expect(deposit!.rows).toHaveLength(1);
  });

  it('a row dated on a day that does not exist (misread 31/02) is an unreadable P2 error, not 2025-02-31', () => {
    const { deposit, issues } = one([
      FWD(110, '10.00'),
      CREDIT(120, '31/02/2025', 'Interest', '1.00', '11.00'),
      CREDIT(130, '07/03/2025', 'Interest', '1.00', '11.00'),
    ]);
    expect(issues).toEqual([{ rule: 'P2', level: 'ERROR', message: 'unreadable statement row', rowIdx: 1 }]);
    expect(deposit!.rows.map((r) => r.date)).toEqual(['2025-03-07']);
  });

  it('reads Buddhist Era dates in the period and rows', () => {
    const rows = [FWD(110, '10.00', '01/01/2568'), CREDIT(120, '29/02/2567', 'Interest', '1.00', '11.00')];
    const { deposit } = one(rows, { period: '01/01/2568 - 31/03/2568' });
    expect(deposit).toMatchObject({ from: '2025-01-01', to: '2025-03-31' });
    expect(deposit!.rows.map((r) => r.date)).toEqual(['2024-02-29']);
  });

  it('rejects the statement (P1) when a period bound is not a real date', () => {
    const r = one([FWD(110, '10.00')], { period: '01/01/2025 - 31/04/2025' });
    expect(r.deposit).toBeUndefined();
    expect(r.issues.map((x) => x.rule)).toEqual(['P1']);
  });

  it('a row with one number that is not an opening row has no amount (P2)', () => {
    const { deposit, issues } = one([line(110, [['06/01/2025', 20], ['Transfer-in', 60], ['5.00', 300]])]);
    expect(issues).toEqual([{ rule: 'P2', level: 'ERROR', message: 'statement row without an amount', rowIdx: 0 }]);
    expect(deposit!.rows).toEqual([]);
  });

  it('an opening-row description with two numbers is treated as a normal row, not the opening', () => {
    const { deposit } = one([
      line(110, [['01/01/2025', 20], ['Balance Forward', 60], ['5.00', 190], ['95.00', 300]]),
    ]);
    expect(deposit!.rows).toHaveLength(1);
    expect(deposit!.rows[0]!.kind).toBe('OTHER');
  });

  it('numbers must be written with 2 decimals and comma thousands; other tokens are not money', () => {
    const { deposit, issues } = one([
      FWD(110, '1,234,567.89'),
      CREDIT(120, '06/01/2025', 'Interest', '1.5', '1,234,568.89'), // "1.5" is not an amount
    ]);
    expect(deposit!.openingBalance).toBe('1234567.89');
    // only one money token on the line -> no amount
    expect(issues.map((i) => [i.rule, i.message])).toEqual([['P2', 'statement row without an amount']]);
  });

  it('a date with day/month out of range is not a real date and the row is reported', () => {
    const { issues } = one([FWD(110, '10.00'), CREDIT(120, '99/99/2025', 'Interest', '1.00', '11.00')]);
    expect(issues.map((i) => i.rule)).toContain('P2');
  });
});

describe('deposit statement row cells', () => {
  it('splits a joined "balance CHANNEL" item into tokens', () => {
    const joined = [
      ...line(120, [['06/01/2025', 20], ['Interest', 60], ['2.00', 260]]),
      it1('12.00 PROMPTPAY', 300, 120, 75),
    ];
    const { deposit } = one([FWD(110, '10.00'), joined]);
    expect(deposit!.rows[0]).toMatchObject({ amount: '2.00', balance: '12.00', channel: 'PROMPTPAY' });
  });

  it('places each token of a joined item at its own offset inside the item (x + index * width / length)', () => {
    // item starts at x=230 (left of the credit column) but "KKAPI" begins 6 chars in: 230 + 6 * 5 = 260 >= 245
    const joined = [
      ...line(120, [['06/01/2025', 20], ['Interest', 60], ['1.00', 215]]),
      it1('11.00 KKAPI', 230, 120, 55),
    ];
    expect(one([FWD(110, '10.00'), joined]).deposit!.rows[0]!.channel).toBe('KKAPI');
  });

  it.each([
    ['AB', undefined], // too short
    ['kkapi', undefined], // lowercase
    ['KKAPI', 'KKAPI'],
    ['DD4400', 'DD4400'],
    ['4DD', undefined], // must start with a letter
  ])('channel %s -> %s', (ch, expected) => {
    const r = one([FWD(110, '10.00'), CREDIT(120, '06/01/2025', 'Interest', '1.00', '11.00', ch)]).deposit!.rows[0]!;
    expect(r.channel).toBe(expected);
    expect('channel' in r).toBe(expected !== undefined);
  });

  it('ignores a channel-looking token left of the credit column (x < 245)', () => {
    const rows = [
      FWD(110, '10.00'),
      line(120, [['06/01/2025', 20], ['Interest', 60], ['1.00', 260], ['11.00', 310], ['KKAPI', 244]]),
    ];
    expect('channel' in one(rows).deposit!.rows[0]!).toBe(false);
  });

  it('joins a wrapped description line and classifies the joined text', () => {
    const rows = [
      FWD(110, '10.00'),
      line(120, [['06/01/2025', 20], ['Transfer-in', 60], ['Other', 100], ['5.00', 260], ['15.00', 310]]),
      line(130, [['Bank', 60], ['IGNORED', 170]]),
    ];
    const r = one(rows).deposit!.rows[0]!;
    expect(r.description).toBe('Transfer-in Other Bank');
    expect(r.kind).toBe('TRANSFER_IN_OTHER_BANK');
  });

  it('a wrapped line before any row, or one without words left of the debit column, changes nothing', () => {
    const rows = [line(105, [['Bank', 60]]), FWD(110, '10.00'), line(120, [['x', 200]])];
    const { deposit, issues } = one(rows);
    expect(issues).toEqual([]);
    expect(deposit!.rows).toEqual([]);
  });

  it('description words stop at x = 160 and money-looking tokens are never description', () => {
    const rows = [
      FWD(110, '10.00'),
      line(120, [['06/01/2025', 20], ['Interest', 60], ['9.99', 100], ['Late', 159], ['Skip', 160], ['1.00', 260], ['11.00', 310]]),
    ];
    // the 9.99 at x=100 is a number too: [9.99, 1.00, 11.00] -> amount is the first, balance the last
    const { deposit, issues } = one(rows);
    expect(deposit!.rows[0]!.description).toBe('Interest Late');
    expect(issues.map((i) => i.rule)).toEqual(['V2']);
  });
});

describe('deposit statement page structure', () => {
  it('missing END OF STATEMENT is a P3 warning; END on any page is enough', () => {
    expect(one([FWD(110, '1.00')], {}, false).issues).toEqual([
      { rule: 'P3', level: 'WARN', message: 'END OF STATEMENT not found: pages may be missing' },
    ]);
    const p1 = page(1, head(), tableHead(), FWD(110, '1.00'));
    const p2 = page(2, tableHead(), end(200));
    expect(readDepositStatement([p1, p2]).issues).toEqual([]);
  });

  it('rows after END OF STATEMENT or after a footer line are not read', () => {
    const afterEnd = one([FWD(110, '10.00'), end(115), CREDIT(120, '06/01/2025', 'Interest', '1.00', '11.00')]);
    expect(afterEnd.deposit!.rows).toEqual([]);
    const footer = [it1('Remark: see back', 20, 115)];
    const afterFooter = one([FWD(110, '10.00'), footer, CREDIT(120, '06/01/2025', 'Interest', '1.00', '11.00')]);
    expect(afterFooter.deposit!.rows).toEqual([]);
    expect(afterFooter.issues.map((i) => i.rule)).toEqual(['P3']) // the footer ends the page before END is reached;
  });

  it.each(['หมายเหตุ', 'Remark:', '*สำหรับ', 'A cheque', 'Page 1 of 2', 'P-S01'])('footer starting "%s" ends the table', (f) => {
    const r = one([FWD(110, '10.00'), [it1(f, 20, 115)], CREDIT(120, '06/01/2025', 'Interest', '1.00', '11.00')]);
    expect(r.deposit!.rows).toEqual([]);
  });

  it('lines at or above the Debit/Credit header are not table rows', () => {
    const items = [...head(), ...CREDIT(90, '06/01/2025', 'Interest', '1.00', '11.00'), ...tableHead(100), ...end(400)];
    expect(readDepositStatement([{ page: 1, items }]).deposit!.rows).toEqual([]);
  });

  it('a page without the column header contributes no rows and no END', () => {
    const p2 = page(2, CREDIT(110, '06/01/2025', 'Interest', '1.00', '11.00'), end(200));
    const r = readDepositStatement([page(1, head(), tableHead(), FWD(110, '10.00')), p2]);
    expect(r.deposit!.rows).toEqual([]);
    expect(r.issues.map((i) => i.rule)).toEqual(['P3']);
  });

  it('keeps running balance and page numbers across pages', () => {
    const p1 = page(1, head(), tableHead(), FWD(110, '10.00'), CREDIT(120, '06/01/2025', 'Interest', '1.00', '11.00'));
    const p2 = page(2, tableHead(), CREDIT(110, '07/01/2025', 'Interest', '2.00', '13.00'), end(200));
    const { deposit, issues } = readDepositStatement([p1, p2]);
    expect(issues).toEqual([]);
    expect(deposit!.rows.map((r) => [r.page, r.amount, r.balance])).toEqual([
      [1, '1.00', '11.00'],
      [2, '2.00', '13.00'],
    ]);
  });
});

describe('deposit statement closing balance', () => {
  it('a header balance that differs from the last row is a V3 warning; the header value wins', () => {
    const { deposit, issues } = one(
      [FWD(110, '10.00'), CREDIT(120, '06/01/2025', 'Interest', '1.00', '11.00')],
      { closing: '12.00' },
    );
    expect(issues).toEqual([
      {
        rule: 'V3',
        level: 'WARN',
        message: 'outstanding balance differs from the last row',
        details: { header: '12.00', lastRow: '11.00' },
      },
    ]);
    expect(deposit!.closingBalance).toBe('12.00');
  });

  it('without a header balance the last row is the closing balance', () => {
    expect(one([FWD(110, '10.00'), CREDIT(120, '06/01/2025', 'Interest', '1.00', '11.00')]).deposit!.closingBalance).toBe('11.00');
  });

  it('a statement with no rows and no header balance is 0.00 / 0.00, with a header balance only the closing is set', () => {
    expect(one([]).deposit).toMatchObject({ openingBalance: '0.00', closingBalance: '0.00' });
    const r = one([], { closing: '5.00' });
    expect(r.deposit).toMatchObject({ openingBalance: '0.00', closingBalance: '5.00' });
    expect(r.issues).toEqual([]);
  });
});

describe('rowKind', () => {
  it.each([
    ['Transfer-in Other Bank', 'TRANSFER_IN_OTHER_BANK'],
    ['Transfer-in', 'TRANSFER_IN'],
    ['TRANSFER-OUT', 'TRANSFER_OUT'],
    ['Transfer - out', 'TRANSFER_OUT'],
    ['Interest', 'INTEREST'],
    ['Bill Payment', 'BILL_PAYMENT'],
    ['Interest paid', 'OTHER'],
    ['Transfer-in Other Bank 2', 'OTHER'],
    ['', 'OTHER'],
  ])('%j -> %s', (d, k) => {
    expect(rowKind(d)).toBe(k);
  });
});

describe('depositStatementParser', () => {
  const title = (extra: string) => [it1('Statement of Deposit Account', 20, 5), it1(extra, 20, 10)];

  it('detect: no title is 0; title with Dime! Save or FCD 0.95; title alone 0.7', () => {
    const d = depositStatementParser.detect;
    expect(d([page(1, [it1('Dime! FCD', 20, 10)])])).toBe(0);
    expect(d([page(1, title('Dime! Save'))])).toBe(0.95);
    expect(d([page(1, title('Dime!  FCD'))])).toBe(0.95);
    expect(d([page(1, title('Other bank'))])).toBe(0.7);
    expect(d([{ page: 1, items: [] }])).toBe(0);
  });

  it('detect only looks at the first page', () => {
    expect(depositStatementParser.detect([page(1, [it1('x', 0, 0)]), page(2, title('Dime! Save'))])).toBe(0);
  });

  it('parse: carries the deposit, the header facts and the page count', () => {
    const p = page(1, head({ closing: '10.00' }), tableHead(), FWD(110, '10.00'), end(200));
    const r = depositStatementParser.parse([p, page(2, [])]);
    expect(r).toMatchObject({
      docType: 'DEPOSIT_STATEMENT',
      pageCount: 2,
      header: { effectiveDate: '2025-03-31', accountNoMasked: 'xxxxxx7890', accountType: 'Dime! FCD' },
      rows: [],
      issues: [],
    });
    expect(r.deposit).toMatchObject({ product: 'FCD', openingBalance: '10.00' });
  });

  it('parse: an unreadable header gives an empty header, no deposit and the P1 issue', () => {
    const r = depositStatementParser.parse([{ page: 1, items: [] }]);
    expect(r.header).toEqual({});
    expect(r).not.toHaveProperty('deposit');
    expect(r.issues.map((i) => i.rule)).toEqual(['P1']);
  });
});
