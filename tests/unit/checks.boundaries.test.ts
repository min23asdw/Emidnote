import { describe, expect, it } from 'vitest';
import { cashCheck, type StatementCash } from '@/domain/checks/cashCheck';
import { holdingsCheck } from '@/domain/checks/holdingsCheck';
import { rateCheck, topUpCheck } from '@/domain/checks/depositChecks';
import type { DepositReport } from '@/domain/tax/depositStatements';
import type { CashMovement } from '@/domain/tax/types';
import { tx } from './domain.helpers';

const move = (
  date: string,
  usd: string,
  kind: CashMovement['kind'] = 'DEPOSIT_USD',
  source: CashMovement['source'] = 'MANUAL',
): CashMovement => ({ id: `${date}-${kind}-${usd}`, date, kind, amountUSD: usd, isRemittanceToThailand: false, source });
const cash = (asOf: string, usd: string, div = '0'): StatementCash => ({ asOf, cashUSD: usd, dividendsToDateUSD: div });
const buy = (date: string, usd: string, symbol = 'AAA', units = '1') =>
  tx({ date, type: 'BUY', symbol, units, gross: [usd, null] });
const sell = (date: string, usd: string, symbol = 'AAA', units = '1') =>
  tx({ date, type: 'SEL', symbol, units, gross: [usd, null] });

/** One month (Jan 31 -> Feb 28), everything covered. Returns that month. */
function oneMonth(change: string, over: { div?: string; txs?: ReturnType<typeof tx>[]; moves?: CashMovement[] } = {}) {
  const r = cashCheck({
    statements: [cash('2025-01-31', '0'), cash('2025-02-28', change, over.div ?? '0')],
    transactions: over.txs ?? [],
    movements: over.moves ?? [],
    isCovered: () => true,
  });
  return r.months[0]!;
}

describe('cashCheck tolerance edges', () => {
  // No trades, so unexplained = cash change and tolerance = $5 (bought 0).
  it('upper edge: exactly +5.00 is ok, 5.01 is a gap', () => {
    expect(oneMonth('5.00').status).toBe('ok');
    expect(oneMonth('5.01').status).toBe('gap');
  });

  it('lower edge with dividends: after >= -(dividends) - 5', () => {
    // dividends 10: after = change - 10; lower bound = -10 - 5 = -15 -> change -5 is exactly on it
    expect(oneMonth('-5.00', { div: '10' })).toMatchObject({ afterDividendsUSD: '-15.00', status: 'ok' });
    expect(oneMonth('-5.01', { div: '10' })).toMatchObject({ afterDividendsUSD: '-15.01', status: 'gap' });
  });

  it('lower edge without dividends: -5.00 ok, -5.01 gap', () => {
    expect(oneMonth('-5.00').status).toBe('ok');
    expect(oneMonth('-5.01').status).toBe('gap');
  });

  it('tolerance is the larger of $5 and 1% of purchases', () => {
    // buy 1000 -> trades -1000, 1% = 10. Money in 1000 cancels the trade: unexplained = change - (-1000) - 1000 = change.
    const moves = [move('2025-02-05', '1000')];
    const txs = [buy('2025-02-06', '1000')];
    expect(oneMonth('10.00', { txs, moves }).status).toBe('ok'); // 10 <= max(5, 10)
    expect(oneMonth('10.01', { txs, moves }).status).toBe('gap');
    expect(oneMonth('-10.00', { txs, moves }).status).toBe('ok');
    expect(oneMonth('-10.01', { txs, moves }).status).toBe('gap');
    // buy 100: 1% = 1 < 5, so $5 stays the floor (max, not min)
    const small = { txs: [buy('2025-02-06', '100')], moves: [move('2025-02-05', '100')] };
    expect(oneMonth('5.00', small).status).toBe('ok');
    expect(oneMonth('5.01', small).status).toBe('gap');
  });

  it('only purchases widen the tolerance: sales and reward shares do not', () => {
    // sell 1000 (+1000) and buy 100 (-100): trades +900, bought 100 -> tol 5. money in 0.
    // unexplained = change - 900; change 905.01 -> 5.01 > 5. If sales counted, tol would be 11 -> ok.
    const txs = [sell('2025-02-06', '1000'), buy('2025-02-07', '100')];
    expect(oneMonth('905.00', { txs }).status).toBe('ok');
    expect(oneMonth('905.01', { txs }).status).toBe('gap');
    // a reward share worth 1000 moves no cash and is not a purchase: change 5.01 stays a gap
    const rew = [tx({ date: '2025-02-06', type: 'REW', units: '1', gross: ['1000.00', null] })];
    expect(oneMonth('5.01', { txs: rew })).toMatchObject({ tradesUSD: '0.00', status: 'gap' });
  });

  it('a derived top-up widens the tolerance by exactly 1.5% of its USD (and a parsed USD deposit does not)', () => {
    const derived = [move('2025-02-05', '1000', 'THB_TO_USD', 'PARSED')];
    // unexplained = change - 1000; tol = 5 + 15 = 20 -> change 1020 ok, 1020.01 gap
    expect(oneMonth('1020.00', { moves: derived }).status).toBe('ok');
    expect(oneMonth('1020.01', { moves: derived }).status).toBe('gap');
    expect(oneMonth('980.00', { moves: derived }).status).toBe('ok');
    expect(oneMonth('979.99', { moves: derived }).status).toBe('gap');
    const parsedDeposit = [move('2025-02-05', '1000', 'DEPOSIT_USD', 'PARSED')];
    expect(oneMonth('1005.01', { moves: parsedDeposit }).status).toBe('gap');
  });
});

describe('cashCheck money and trade amounts', () => {
  it('a sale adds its net proceeds (gross - fee - tax), a purchase takes gross + fee', () => {
    const txs = [
      // SEL: 100.00 - 1.00 fee - 0.50 tax = 98.50 (gross would be 100.00)
      tx({ date: '2025-02-05', type: 'SEL', units: '1', gross: ['100.00', null], fee: ['1.00', null], wht: ['0.50', '0'] }),
      // BUY: 100.00 + 1.00 fee = 101.00
      tx({ date: '2025-02-06', type: 'BUY', units: '1', gross: ['100.00', null], fee: ['1.00', null] }),
    ];
    // trades = 98.50 - 101.00 = -2.50
    expect(oneMonth('-2.50', { txs })).toMatchObject({ tradesUSD: '-2.50', unexplainedUSD: '0.00', status: 'ok' });
  });

  it('every inflow kind (incl. interest) counts as money in, every outflow kind as money out', () => {
    const moves = [
      move('2025-02-03', '100', 'THB_TO_USD'),
      move('2025-02-04', '10', 'DEPOSIT_USD'),
      move('2025-02-05', '1', 'INTEREST'),
      move('2025-02-06', '30', 'USD_TO_THB'),
      move('2025-02-07', '4', 'WITHDRAW_USD'),
    ];
    // in = 100 + 10 + 1 = 111; out = 30 + 4 = 34; change = 111 - 34 = 77 explains everything
    expect(oneMonth('77.00', { moves })).toMatchObject({
      moneyInUSD: '111.00',
      moneyOutUSD: '34.00',
      unexplainedUSD: '0.00',
      status: 'ok',
    });
  });

  it('THB-only deposits (no USD) are not money in', () => {
    const thb: CashMovement = { ...move('2025-02-03', '0', 'DEPOSIT_THB'), amountUSD: undefined, amountTHB: '5000' };
    expect(oneMonth('0.00', { moves: [thb] })).toMatchObject({ moneyInUSD: '0.00', moneyOutUSD: '0.00' });
  });
});

// ---- deposit checks ----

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

describe('rateCheck tolerance', () => {
  const bot = new Map([['2025-03', '30']]);
  const rowFor = (fx: string) =>
    rateCheck(report(), [{ ...move('2025-03-10', '100', 'THB_TO_USD', 'PARSED'), fx }], bot)[0]!;

  it('exactly 3% off is fine (above or below), anything more is flagged', () => {
    // 30.90 / 30 = 1.03 -> +3.00%; 30.91 / 30 = 1.030333 -> +3.03%
    expect(rowFor('30.90')).toMatchObject({ diffPct: '3.00', flagged: false });
    expect(rowFor('30.91')).toMatchObject({ diffPct: '3.03', flagged: true });
    // 29.10 / 30 = 0.97 -> -3.00%; 29.09 / 30 = 0.969667 -> -3.03%
    expect(rowFor('29.10')).toMatchObject({ diffPct: '-3.00', flagged: false });
    expect(rowFor('29.09')).toMatchObject({ diffPct: '-3.03', flagged: true });
  });

  it('4% off is already flagged (tolerance is 3, not 5)', () => {
    // 31.20 / 30 = 1.04
    expect(rowFor('31.20')).toMatchObject({ diffPct: '4.00', flagged: true });
  });
});

describe('topUpCheck short tolerance and unused window', () => {
  const covered = [{ from: '2025-02-01', to: '2025-02-28' }];
  const shortFor = (usd: string) =>
    topUpCheck({ covered, transactions: [buy('2025-02-10', usd)], movements: [], cashAt: new Map() }).short;

  it('a purchase with no money behind it: up to $25 is not a finding, above is', () => {
    expect(shortFor('25.00')).toEqual([]); // gap 25 is not > 25
    expect(shortFor('25.01')).toEqual([{ from: '2025-02-10', to: '2025-02-10', maxUSD: '25.01' }]);
    expect(shortFor('20.00')).toEqual([]);
    expect(shortFor('30.00')).toEqual([{ from: '2025-02-10', to: '2025-02-10', maxUSD: '30.00' }]);
  });

  // money in on 2025-02-10; a purchase `offset` days from it
  const unusedWith = (offset: number) => {
    const d = new Date(Date.UTC(2025, 1, 10 + offset)).toISOString().slice(0, 10);
    return topUpCheck({
      covered,
      transactions: [buy(d, '100')],
      movements: [move('2025-02-10', '100')],
      cashAt: new Map(),
    }).unused;
  };

  it('money is "used" by a purchase from the day before to 7 days after, not beyond', () => {
    expect(unusedWith(-2)).toEqual([{ date: '2025-02-10', usd: '100.00' }]);
    expect(unusedWith(-1)).toEqual([]);
    expect(unusedWith(0)).toEqual([]);
    expect(unusedWith(3)).toEqual([]);
    expect(unusedWith(4)).toEqual([]); // inside 7 days, outside a 3-day window
    expect(unusedWith(7)).toEqual([]);
    expect(unusedWith(8)).toEqual([{ date: '2025-02-10', usd: '100.00' }]);
  });
});

// ---- holdings ----

describe('holdingsCheck boundaries', () => {
  const stmt = (asOf: string, rows: [string, string][]) => ({
    asOf,
    holdings: rows.map(([symbol, shares]) => ({ symbol, shares, avgCostUSD: '1' })),
  });
  const one = (printed: string, ledger: string) =>
    holdingsCheck([stmt('2025-01-31', [['A', printed]])], [buy('2025-01-02', '10', 'A', ledger)]);

  it('a difference of exactly 0.000002 shares is rounding; 0.000003 is a real difference', () => {
    expect(one('2.000002', '2')).toEqual({ months: [{ asOf: '2025-01-31', symbols: 1, matched: 1 }], findings: [] });
    expect(one('1.999998', '2').findings).toEqual([]);
    expect(one('2.000003', '2').findings).toEqual([
      { kind: 'DIFFERENT', symbol: 'A', statementShares: '2.000003', ledgerShares: '2', from: '2025-01-31', to: '2025-01-31' },
    ]);
  });

  it('a ratio of about 1 is not a split', () => {
    // 2.000003 / 2 = 1.0000015 -> rounds to 1, below the minimum of 2
    expect(one('2.000003', '2').findings.map((f) => f.kind)).toEqual(['DIFFERENT']);
  });

  it('1:2 and 2:1 are splits (the smallest whole ratio)', () => {
    expect(one('10', '5').findings).toMatchObject([{ kind: 'SPLIT', split: { from: 1, to: 2 } }]);
    expect(one('5', '10').findings).toMatchObject([{ kind: 'SPLIT', split: { from: 2, to: 1 } }]);
  });

  it('the split ratio must be within 0.1% of a whole number', () => {
    // 10.0099 / 5 = 2.00198: error 0.00198 / 2 = 0.099% -> split. 10.01 / 5 = 2.002: error exactly 0.1% -> not.
    expect(one('10.0099', '5').findings.map((f) => f.kind)).toEqual(['SPLIT']);
    expect(one('10.01', '5').findings.map((f) => f.kind)).toEqual(['DIFFERENT']);
  });

  it('a ledger holding of rounding dust is not a symbol; just above it is', () => {
    const stmts = [stmt('2025-01-31', [['Y', '1']])];
    const dust = (units: string) => holdingsCheck(stmts, [buy('2025-01-02', '1', 'Y', '1'), buy('2025-01-03', '1', 'X', units)]);
    expect(dust('0.000002')).toEqual({ months: [{ asOf: '2025-01-31', symbols: 1, matched: 1 }], findings: [] });
    const above = dust('0.000003');
    expect(above.months).toEqual([{ asOf: '2025-01-31', symbols: 2, matched: 1 }]);
    expect(above.findings).toEqual([
      { kind: 'GONE', symbol: 'X', shares: '0.000003', from: '2025-01-31', to: '2025-01-31' },
    ]);
  });

  it('a rename within rounding of the old count is a rename (edge 0.000002 is still "same")', () => {
    const r = holdingsCheck(
      [stmt('2025-01-31', [['OLD', '3']]), stmt('2025-02-28', [['NEW', '3.000002']])],
      [buy('2025-01-02', '10', 'OLD', '3')],
    );
    expect(r.findings).toEqual([
      {
        kind: 'RENAME',
        from: '2025-01-31',
        to: '2025-02-28',
        oldSymbol: 'OLD',
        newSymbol: 'NEW',
        shares: '3.000002',
      },
    ]);
  });

  it('a trade on the statement date counts for that month, the next day does not', () => {
    const r = holdingsCheck(
      [stmt('2025-01-31', [['A', '100']]), stmt('2025-02-28', [['A', '101']])],
      [buy('2025-01-31', '10', 'A', '100'), buy('2025-02-01', '1', 'A', '1')],
    );
    expect(r.months).toEqual([
      { asOf: '2025-01-31', symbols: 1, matched: 1 },
      { asOf: '2025-02-28', symbols: 1, matched: 1 },
    ]);
    expect(r.findings).toEqual([]);
  });
});
