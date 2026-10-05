import { describe, expect, it } from 'vitest';
import { cashCheck, monthEnd, nextDay, statementCash, type StatementCash } from '@/domain/checks/cashCheck';
import { holdingsCheck } from '@/domain/checks/holdingsCheck';
import { continuityCheck, rateCheck, topUpCheck } from '@/domain/checks/depositChecks';
import { runCrossChecks } from '@/domain/checks';
import type { DepositReport } from '@/domain/tax/depositStatements';
import type { CashMovement } from '@/domain/tax/types';
import type { RawPage, StatementSummary } from '@/domain/types';
import { readCashAndTotal, readHoldings } from '@/parsers/dime/statementHoldings';
import { tx } from './domain.helpers';

const move = (date: string, usd: string, kind: CashMovement['kind'] = 'THB_TO_USD'): CashMovement => ({
  id: `${date}-${kind}-${usd}`,
  date,
  kind,
  amountUSD: usd,
  isRemittanceToThailand: kind === 'USD_TO_THB',
  source: 'PARSED',
});
const cash = (asOf: string, usd: string, div = '0'): StatementCash => ({ asOf, cashUSD: usd, dividendsToDateUSD: div });
const buy = (date: string, usd: string, symbol = 'AAA', units = '1') =>
  tx({ date, type: 'BUY', symbol, units, gross: [usd, null] });
const sell = (date: string, usd: string, symbol = 'AAA', units = '1') =>
  tx({ date, type: 'SEL', symbol, units, gross: [usd, null] });
const always = () => true;

describe('check 1: USD cash month by month', () => {
  it('a complete month leaves only the dividend (net of US tax) unexplained', () => {
    const r = cashCheck({
      statements: [cash('2025-01-31', '0', '10'), cash('2025-02-28', '8.5', '20')],
      transactions: [buy('2025-02-10', '100')],
      movements: [move('2025-02-09', '100')],
      isCovered: always,
    });
    expect(r.months[0]).toMatchObject({
      from: '2025-02-01',
      tradesUSD: '-100.00',
      moneyInUSD: '100.00',
      dividendsGrossUSD: '10.00',
      unexplainedUSD: '8.50',
      afterDividendsUSD: '-1.50',
      status: 'ok',
    });
  });

  it('money and trade on either side of a month end offset: "timing"; a lone difference: "gap"', () => {
    const statements = [
      cash('2025-01-31', '0'),
      cash('2025-02-28', '0'),
      cash('2025-03-31', '0'),
      cash('2025-04-30', '0'),
    ];
    const r = cashCheck({
      statements,
      transactions: [buy('2025-02-27', '100'), buy('2025-04-10', '50')],
      movements: [move('2025-03-01', '100'), move('2025-04-10', '10')],
      isCovered: always,
    });
    expect(r.months.map((m) => m.status)).toEqual(['timing', 'timing', 'gap']);
    // each timing month names the month it cancels against and what the two leave together
    expect(r.months.map((m) => m.pair)).toEqual([
      { to: '2025-03-31', afterDividendsUSD: '0.00' },
      { to: '2025-02-28', afterDividendsUSD: '0.00' },
      undefined,
    ]);
    expect(r.coveredRemainderUSD).toBe('40.00');
  });

  it('months without deposit statements are "uncovered"; withdrawals and sales count', () => {
    const r = cashCheck({
      statements: [cash('2025-01-31', '0'), cash('2025-02-28', '30')],
      transactions: [sell('2025-02-05', '100')],
      movements: [move('2025-02-06', '70', 'USD_TO_THB')],
      isCovered: (d) => d >= '2025-02-10',
    });
    expect(r.months[0]).toMatchObject({
      covered: false,
      status: 'uncovered',
      moneyOutUSD: '70.00',
      afterDividendsUSD: '0.00',
    });
  });

  it('statement cash is the printed Cash Balance, and money up to the calendar month end belongs to the month', () => {
    const s: StatementSummary = {
      asOf: '2025-09-30',
      dividendsToDateUSD: '1',
      dividendsToDateTHB: '33',
      totalUSD: '1000.00',
      cashUSD: '450.68',
    };
    expect(statementCash(s)).toEqual({ asOf: '2025-09-30', cashUSD: '450.68', dividendsToDateUSD: '1' });
    expect(statementCash({ ...s, cashUSD: undefined })).toBeNull();
    expect(nextDay('2025-12-31')).toBe('2026-01-01');
    expect(monthEnd('2026-01-30')).toBe('2026-01-31');
    expect(monthEnd('2024-02-28')).toBe('2024-02-29');
    // "30 January" is a Friday; the Saturday top-up is already in its cash, and is not counted again in February
    const r = cashCheck({
      statements: [cash('2025-12-31', '0'), cash('2026-01-30', '126.84'), cash('2026-02-27', '0')],
      transactions: [buy('2026-01-20', '100'), buy('2026-02-02', '126.84')],
      movements: [move('2026-01-20', '100'), move('2026-01-31', '126.84')],
      isCovered: always,
    });
    expect(r.months.map((m) => [m.from, m.to, m.afterDividendsUSD, m.status])).toEqual([
      ['2026-01-01', '2026-01-30', '0.00', 'ok'],
      ['2026-02-01', '2026-02-27', '0.00', 'ok'],
    ]);
  });

  it('a derived top-up (Save → Dime USD) widens the tolerance by 1.5% of its USD', () => {
    const derived = { ...move('2025-02-10', '1000'), source: 'PARSED' as const };
    const r = cashCheck({
      statements: [cash('2025-01-31', '0'), cash('2025-02-28', '0')],
      transactions: [buy('2025-02-11', '1012')],
      movements: [derived],
      isCovered: always,
    });
    // $12 left: over $5 / 1% of $1,012 alone, within + 1.5% of $1,000
    expect(r.months[0]).toMatchObject({ afterDividendsUSD: '12.00', status: 'ok' });
  });
});

describe('check 5: holdings against the notes', () => {
  const stmt = (asOf: string, rows: [string, string][]) => ({
    asOf,
    holdings: rows.map(([symbol, shares]) => ({ symbol, shares, avgCostUSD: '1' })),
  });

  it('explains splits, renames, closures and entitlements, once each, and carries them forward', () => {
    const trades = [
      buy('2025-01-02', '10', 'REV', '133'),
      buy('2025-01-02', '10', 'FWD', '2'),
      buy('2025-01-02', '10', 'OLD', '3'),
      buy('2025-01-02', '10', 'OLDS', '30'),
      buy('2025-01-02', '10', 'FUND', '6'),
      buy('2025-01-02', '10', 'ODD', '5'),
      // after the reverse split the user sells at the new count
      sell('2025-03-10', '1', 'REV', '0.33'),
    ];
    const r = holdingsCheck(
      [
        stmt('2025-01-31', [
          ['REV', '133'],
          ['FWD', '2'],
          ['OLD', '3'],
          ['OLDS', '30'],
          ['FUND', '6'],
          ['ODD', '5'],
        ]),
        stmt('2025-02-28', [
          ['REV', '1.33'],
          ['FWD', '6'],
          ['NEW', '3'],
          ['NEWS', '5'],
          ['RTS', '63.3408593'],
          ['ODD', '4'],
        ]),
        stmt('2025-03-31', [
          ['REV', '1'],
          ['FWD', '6'],
          ['NEW', '3'],
          ['NEWS', '5'],
          ['RTS', '63.3408593'],
          ['ODD', '4'],
        ]),
      ],
      trades,
    );
    expect(r.months.map((m) => [m.asOf, m.symbols, m.matched])).toEqual([
      ['2025-01-31', 6, 6],
      ['2025-02-28', 9, 0],
      ['2025-03-31', 7, 4], // REV, FWD, NEW, NEWS agree once the Feb findings are applied
    ]);
    const window = { from: '2025-01-31', to: '2025-02-28' };
    expect(r.findings).toEqual([
      { kind: 'RENAME', ...window, oldSymbol: 'OLD', newSymbol: 'NEW', shares: '3' },
      { kind: 'RENAME', ...window, oldSymbol: 'OLDS', newSymbol: 'NEWS', shares: '5', split: { from: 6, to: 1 } },
      { kind: 'GONE', symbol: 'FUND', shares: '6', ...window },
      { kind: 'SPLIT', symbol: 'FWD', split: { from: 1, to: 3 }, before: '2', after: '6', ...window },
      { kind: 'DIFFERENT', symbol: 'ODD', statementShares: '4', ledgerShares: '5', ...window },
      { kind: 'SPLIT', symbol: 'REV', split: { from: 100, to: 1 }, before: '133', after: '1.33', ...window },
      { kind: 'STATEMENT_ONLY', symbol: 'RTS', shares: '63.3408593', ...window },
    ]);
  });

  it('rounding of the seventh decimal is not a difference; statements without holdings are skipped', () => {
    const r = holdingsCheck(
      [stmt('2025-01-31', [['A', '2.296295']]), { asOf: '2025-02-28' }],
      [buy('2025-01-02', '10', 'A', '2.29629495')],
    );
    expect(r).toEqual({ months: [{ asOf: '2025-01-31', symbols: 1, matched: 1 }], findings: [] });
  });
});

const report = (over: Partial<DepositReport> = {}): DepositReport => ({
  statements: [],
  exchanges: [],
  duplicateRows: 0,
  counted: 0,
  skipped: { FROM_OTHER_BANK: 0, THAI_INTEREST: 0, PAYMENT: 0, EXCHANGE: 0, OTHER: 0 },
  review: [],
  covered: [],
  ...over,
});
const st = (from: string, to: string, opening: string, closing: string, product: 'SAVE' | 'FCD' = 'SAVE') => ({
  documentId: `${product}${from}`,
  product,
  account: 'xxxx1',
  from,
  to,
  openingBalance: opening,
  closingBalance: closing,
});

describe('check 2: statement continuity', () => {
  it('finds missing days and a balance that does not carry over', () => {
    const r = continuityCheck(
      report({
        statements: [
          st('2025-01-01', '2025-03-31', '0', '10'),
          st('2025-04-01', '2025-06-30', '11', '5'),
          st('2025-08-01', '2025-09-30', '5', '0'),
          st('2025-01-01', '2025-09-30', '0', '0', 'FCD'),
        ],
        covered: [
          { from: '2025-01-01', to: '2025-06-30' },
          { from: '2025-08-01', to: '2025-09-30' },
        ],
      }),
      [buy('2024-12-15', '1'), buy('2025-07-15', '1'), buy('2025-10-03', '1')],
    );
    expect(r.issues).toEqual([
      {
        kind: 'BALANCE_BREAK',
        product: 'SAVE',
        account: 'xxxx1',
        from: '2025-03-31',
        to: '2025-04-01',
        closing: '10',
        opening: '11',
      },
      { kind: 'GAP', product: 'SAVE', account: 'xxxx1', from: '2025-07-01', to: '2025-07-31' },
    ]);
    expect(r.uncovered).toEqual([
      { from: '2024-12-15', to: '2024-12-31' },
      { from: '2025-07-01', to: '2025-07-31' },
      { from: '2025-10-01', to: '2025-10-03' },
    ]);
  });

  it('nothing to say without statements', () => {
    expect(continuityCheck(report(), [buy('2025-01-01', '1')])).toEqual({ issues: [], uncovered: [] });
  });
});

describe('check 3: exchange rates', () => {
  it('compares with the closer of the two month-end BOT rates and flags more than 3%', () => {
    const rows = rateCheck(
      report({ exchanges: [{ date: '2025-03-15', thb: '3100', usd: '100', rate: '31.0000' }] }),
      [
        { ...move('2025-03-03', '100'), fx: '32.9' },
        { ...move('2025-03-20', '100'), fx: '36.00' },
        { ...move('2025-05-01', '100'), fx: '33' },
      ],
      new Map([
        ['2025-02', '33.00'],
        ['2025-03', '31.50'],
      ]),
    );
    expect(rows.map((r) => [r.date, r.kind, r.bot, r.diffPct, r.flagged])).toEqual([
      ['2025-03-03', 'TOP_UP', '33.00', '-0.30', false],
      ['2025-03-15', 'EXCHANGE', '31.50', '-1.59', false],
      ['2025-03-20', 'TOP_UP', '33.00', '9.09', true],
      ['2025-05-01', 'TOP_UP', undefined, undefined, false],
    ]);
  });
});

describe('check 4: top-ups and purchases', () => {
  const covered = [{ from: '2025-02-01', to: '2025-03-31' }];

  it('one missing transfer is one stretch, ended by the next month-end statement', () => {
    const r = topUpCheck({
      covered,
      transactions: [buy('2025-02-03', '450'), buy('2025-02-10', '100'), buy('2025-03-05', '100')],
      movements: [move('2025-02-10', '100'), move('2025-03-04', '100')],
      cashAt: new Map([
        ['2025-01-31', '0'],
        ['2025-02-28', '0'],
      ]),
    });
    expect(r.short).toEqual([{ from: '2025-02-03', to: '2025-02-28', maxUSD: '450.00' }]);
    expect(r.unused).toEqual([]);
    expect(r.openingUSD).toBe('0.00');
  });

  it("tomorrow's money pays for today; money never spent is reported", () => {
    const r = topUpCheck({
      covered,
      transactions: [buy('2025-02-03', '100')],
      movements: [move('2025-02-04', '100'), move('2025-03-01', '50'), move('2025-03-02', '5', 'USD_TO_THB')],
      cashAt: new Map(),
    });
    expect(r.short).toEqual([]);
    expect(r.unused).toEqual([{ date: '2025-03-01', usd: '50.00' }]);
  });
});

describe('runCrossChecks', () => {
  it('one statement per month end, counts what needs re-importing, and runs every check', () => {
    const base = { asOf: '2025-01-31', dividendsToDateUSD: '0', dividendsToDateTHB: '0' };
    const r = runCrossChecks({
      statements: [
        { ...base, fxBot: '33' },
        { ...base, fxBot: '33', totalUSD: '10', cashUSD: '10', holdings: [] },
        { ...base, asOf: '2025-02-28' },
      ],
      transactions: [],
      movements: [],
      depositMovements: [],
      deposits: report(),
    });
    expect(r.statementsWithDetail).toBe(1);
    expect(r.statementsWithoutDetail).toBe(1);
    expect(r.cash.months).toEqual([]);
    expect(r.holdings.months).toEqual([]);
    expect(r.topUps.short).toEqual([]);
  });
});

describe('monthly statement v2: cash, total and holdings', () => {
  const item = (str: string, x: number, y: number, w = str.length * 4) => ({ str, x, y, w, h: 8 });
  const page1: RawPage = {
    page: 1,
    items: [
      item('มูลค่าเงินลงทุนรวม / Total Balance', 36, 245),
      item('11,698', 36, 267, 30),
      item('.75 USD', 66, 267),
      item('ยอดเงินคงเหลือในบัญชี / Cash Balance', 397, 267),
      item('≈ 383,000.00 THB', 36, 283),
      item('450.68 USD', 397, 283),
    ],
  };
  it('reads the split total and the cash under its label', () => {
    expect(readCashAndTotal(page1)).toEqual({ totalUSD: '11698.75', cashUSD: '450.68' });
    expect(readCashAndTotal({ page: 1, items: [] })).toEqual({});
  });

  it('reads holdings rows: ticker at the left, numbers by column; rows without a price keep their shares', () => {
    const page: RawPage = {
      page: 3,
      items: [
        item('Stock Name', 45, 204),
        item('Shares', 190, 204),
        item('ACGL', 24, 307),
        item('1.23%', 118, 307),
        item('2.5000000', 197, 307),
        item('90.12', 287, 307),
        item('95.00', 353, 307),
        item('+ 5.42%', 395, 307),
        item('+ 12.20', 463, 307),
        item('237.50', 548, 307),
        item('Arch Capital Group Ltd', 24, 318),
        item('AIMI', 24, 343),
        item('0.00%', 118, 343),
        item('133.0000000', 189, 343),
        item('1.50', 291, 343),
        item('รวม', 30, 380),
        item('100.00%', 116, 380),
      ],
    };
    expect(readHoldings([page])).toEqual([
      { symbol: 'ACGL', shares: '2.5000000', avgCostUSD: '90.12', priceUSD: '95.00', marketValueUSD: '237.50' },
      { symbol: 'AIMI', shares: '133.0000000', avgCostUSD: '1.50' },
    ]);
    expect(readHoldings([{ page: 4, items: [item('No table here', 24, 300)] }])).toEqual([]);
  });
});
