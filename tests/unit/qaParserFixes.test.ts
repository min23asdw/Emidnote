import { describe, expect, it } from 'vitest';
import type { RawItem, RawPage } from '@/domain/types';
import { readTableRows, type ColumnSpec } from '@/parsers/dime/table';
import { readHoldingsWithIssues } from '@/parsers/dime/statementHoldings';
import { monthlyStatementParser, readStatementSummary } from '@/parsers/dime/monthlyStatement';
import { readDepositStatement } from '@/parsers/kkp/depositStatement';

const it1 = (str: string, x: number, y: number, w = str.length * 5): RawItem => ({ str, x, y, w, h: 8 });
const pg = (n: number, items: RawItem[]): RawPage => ({ page: n, items });

describe('P1: table pages without a header', () => {
  const COLS: readonly ColumnSpec<'id' | 'val'>[] = [
    { key: 'id', header: 'Order ID' },
    { key: 'val', header: 'Value' },
  ];
  const table = { columns: COLS, anchorKey: 'id' as const, anchorRe: /^\d{4,}$/ };
  const parse = (_p: RawPage, _l: unknown, row: { anchor: RawItem }) => ({ tx: row.anchor.str, issues: [] });
  const header = [it1('Order ID', 20, 50), it1('Value', 120, 50)];
  const rowAt = (id: string, y: number) => [it1(id, 20, y), it1('1.00', 120, y)];

  it('reuses the last header layout on a continuation page', () => {
    const r = readTableRows(
      [pg(1, [...header, ...rowAt('11110001', 80)]), pg(2, [...rowAt('11110002', 40), ...rowAt('11110003', 70)])],
      table,
      parse,
    );
    expect(r.rows).toEqual(['11110001', '11110002', '11110003']);
    expect(r.rowsPerPage).toEqual({ 1: 1, 2: 2 });
    expect(r.issues).toEqual([]);
  });

  it('stays quiet when no header was ever seen (the document already fails V8 for having no rows)', () => {
    const r = readTableRows([pg(1, rowAt('11110001', 80))], table, parse);
    expect(r.rows).toEqual([]);
    expect(r.issues).toEqual([]);
  });

  it('stays quiet on a terms/footer page whose 4+ digit numbers sit outside the Order ID column (real notes)', () => {
    const footer = [it1('1234', 167, 700), it1('20240101', 181, 700), it1('5678', 264, 760), it1('0212345678', 295, 760)];
    const r = readTableRows([pg(1, [...header, ...rowAt('11110001', 80)]), pg(2, footer)], table, parse);
    expect(r.rows).toEqual(['11110001']);
    expect(r.issues).toEqual([]);
  });

  it('warns when a continuation page has an order id in the Order ID column but no row is read', () => {
    const skip = (_p: RawPage, _l: unknown, row: { anchor: RawItem }) =>
      row.anchor.str === '99999999' ? { issues: [] } : { tx: row.anchor.str, issues: [] };
    const r = readTableRows(
      [pg(1, [...header, ...rowAt('11110001', 80)]), pg(2, [it1('99999999', 20, 60)])],
      table,
      skip,
    );
    expect(r.rows).toEqual(['11110001']);
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]).toMatchObject({ rule: 'P6', level: 'WARN' });
  });

  it('stays quiet on a header-less page with nothing order-like', () => {
    const r = readTableRows([pg(1, [it1('Terms and conditions', 20, 80)])], table, parse);
    expect(r.issues).toEqual([]);
  });
});

describe('P4: holdings rows that cannot be read', () => {
  const head = [it1('Stock Name', 45, 200), it1('Shares', 190, 200)];
  const full = (sym: string, y: number) => [
    it1(sym, 24, y),
    it1('1.00%', 118, y),
    it1('2.0000000', 197, y),
    it1('90.12', 287, y),
  ];

  it('warns per row with a symbol when shares / avg cost are unreadable', () => {
    const page = pg(3, [...head, ...full('AAA', 300), it1('BBB', 24, 330), it1('1.00%', 118, 330), it1('9.99', 550, 330)]);
    const r = readHoldingsWithIssues([page]);
    expect(r.holdings.map((h) => h.symbol)).toEqual(['AAA']);
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]).toMatchObject({ level: 'WARN', details: { symbol: 'BBB' } });
  });

  it('reads a header-less continuation page with the last header layout', () => {
    const r = readHoldingsWithIssues([pg(3, [...head, ...full('AAA', 300)]), pg(4, full('CCC', 60))]);
    expect(r.holdings.map((h) => h.symbol)).toEqual(['AAA', 'CCC']);
    expect(r.issues).toEqual([]);
  });

  it('reproduces the constants on the real header positions (Price matches exactly, not Total Return)', () => {
    const real = [
      it1('Stock Name', 45, 200),
      it1('Shares', 190, 200),
      it1('Average Cost', 257, 200),
      it1('Price', 336, 200),
      it1('Total Return', 459, 200),
      it1('Market Value', 525, 200),
      it1('Price Target', 600, 200),
      it1('ACGL', 24, 307),
      it1('2.5000000', 197, 307),
      it1('90.12', 287, 307),
      it1('95.00', 353, 307),
      it1('5.42', 395, 307),
      it1('12.20', 463, 307),
      it1('237.50', 548, 307),
      it1('AIMI', 24, 343),
      it1('133.0000000', 189, 343),
      it1('1.50', 291, 343),
    ];
    expect(readHoldingsWithIssues([pg(3, real)]).holdings).toEqual([
      { symbol: 'ACGL', shares: '2.5000000', avgCostUSD: '90.12', priceUSD: '95.00', marketValueUSD: '237.50' },
      { symbol: 'AIMI', shares: '133.0000000', avgCostUSD: '1.50' },
    ]);
  });

  it('derives column ranges from the header when all four labels are present', () => {
    const shifted = [
      it1('Stock Name', 45, 200),
      it1('Shares', 300, 200),
      it1('Average Cost', 380, 200),
      it1('Price', 450, 200),
      it1('Market Value', 520, 200),
      it1('DDD', 24, 300),
      it1('310.0000000', 295, 300),
      it1('11.50', 385, 300),
      it1('12.00', 455, 300),
      it1('99.00', 530, 300),
    ];
    const r = readHoldingsWithIssues([pg(3, shifted)]);
    expect(r.holdings).toEqual([
      { symbol: 'DDD', shares: '310.0000000', avgCostUSD: '11.50', priceUSD: '12.00', marketValueUSD: '99.00' },
    ]);
  });
});

describe('P5: monthly summary without a dividend phrase', () => {
  const text = 'ข้อมูล ณ 30 กันยายน 2568 / As of 30 September 2025 1 USD = 32.14 THB';
  it('keeps the date and rate; dividends are zero', () => {
    expect(readStatementSummary(text)).toEqual({
      asOf: '2025-09-30',
      dividendsToDateUSD: '0',
      dividendsToDateTHB: '0',
      fxBot: '32.14',
    });
  });
  it('still keeps cash and total in the parsed statement', () => {
    const pages = [
      pg(1, [
        it1('Offshore Securities Account Monthly Statement', 20, 10),
        it1(text, 20, 30),
        it1('มูลค่าเงินลงทุนรวม / Total Balance', 36, 245),
        it1('11,698', 36, 267, 30),
        it1('.75 USD', 66, 267),
        it1('ยอดเงินคงเหลือในบัญชี / Cash Balance', 397, 267),
        it1('450.68 USD', 397, 283),
      ]),
    ];
    const r = monthlyStatementParser.parse(pages);
    expect(r.statement).toMatchObject({ asOf: '2025-09-30', cashUSD: '450.68', totalUSD: '11698.75' });
    expect(r.issues).toEqual([]);
  });
  it('warns when the dividend label is present but its amount cannot be read', () => {
    const pages = [
      pg(1, [
        it1('Offshore Securities Account Monthly Statement', 20, 10),
        it1(text, 20, 30),
        it1('( ไม่รวมเงินปันผลตั้งแต่ลงทุน ?? USD )', 20, 50),
      ]),
    ];
    const r = monthlyStatementParser.parse(pages);
    expect(r.statement).toMatchObject({ asOf: '2025-09-30', dividendsToDateUSD: '0' });
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]).toMatchObject({ level: 'WARN' });
  });
  it('still returns nothing without the as-of date', () => {
    expect(readStatementSummary('( ไม่รวมเงินปันผลตั้งแต่ลงทุน 1.00 USD ≈ 32.00 THB )')).toBeUndefined();
  });
});

describe('P2: deposit statement without a readable table header', () => {
  it('fails with an error issue instead of an empty successful statement', () => {
    const page = pg(1, [
      it1('Statement of Deposit Account', 20, 5),
      it1('Dime! FCD', 20, 10),
      it1('01/01/2025 - 31/03/2025', 20, 20),
      it1('ถอน', 186, 100),
      it1('ฝาก', 252, 100),
      it1('END OF STATEMENT', 100, 400),
    ]);
    const r = readDepositStatement([page]);
    expect(r.deposit).toBeUndefined();
    expect(r.issues[0]).toMatchObject({ rule: 'P1', level: 'ERROR' });
  });
});
