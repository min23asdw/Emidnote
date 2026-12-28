import { describe, expect, it } from 'vitest';
import {
  answerId,
  applyCorporateActions,
  detectCorporateActions,
  splitQuestions,
  type CorporateAction,
} from '@/domain/corporateActions';
import { tx } from './domain.helpers';

/* Boundaries of corporate-action detection and renames, added after mutation testing. */

const stmt = (asOf: string, rows: [string, string][]) => ({
  asOf,
  holdings: rows.map(([symbol, shares]) => ({ symbol, shares, avgCostUSD: '1' })),
});
const buy = (date: string, symbol: string, units: string) =>
  tx({ date, type: 'BUY', symbol, units, gross: ['1', '33'] });
const rename = (date: string): CorporateAction => ({
  id: 'r',
  kind: 'RENAME',
  symbol: 'OLD',
  newSymbol: 'NEW',
  date,
  window: { from: '2025-01-31', to: date },
  uncertain: false,
});

describe('detection tolerance for the share count after a split', () => {
  const trades = [buy('2025-01-10', 'S', '1000')];
  const after = (shares: string) =>
    detectCorporateActions([stmt('2025-01-31', [['S', '1000']]), stmt('2025-02-28', [['S', shares]])], trades);

  it('an exact 10:1 fits: certain, dated on the later statement', () => {
    expect(after('100').map((a) => [a.split, a.date, a.uncertain])).toEqual([
      [{ from: 10, to: 1 }, '2025-02-28', false],
    ]);
  });

  it('1.5 millionths of a share off still fits (tolerance 0.000002)', () => {
    expect(after('100.0000015').map((a) => a.uncertain)).toEqual([false]);
  });

  it('3 millionths off does not fit: flagged uncertain, dated on the later statement', () => {
    expect(after('100.000003').map((a) => [a.date, a.uncertain])).toEqual([['2025-02-28', true]]);
  });

  it('0.05 shares off (a 10:1 ratio within 0.1%) is flagged uncertain', () => {
    // 1000 / 100.05 = 9.995, within the ratio tolerance, but 1000 / 10 = 100 is 0.05 away from the statement
    expect(after('100.05').map((a) => [a.split, a.date, a.uncertain])).toEqual([
      [{ from: 10, to: 1 }, '2025-02-28', true],
    ]);
  });
});

describe('a rename only reaches trades before its date', () => {
  const run = (date: string) =>
    applyCorporateActions([buy(date, 'OLD', '1')], [rename('2025-03-01')]).transactions.map((t) => t.symbol);

  it('a trade the day before the rename moves to the new symbol', () => {
    expect(run('2025-02-28')).toEqual(['NEW']);
  });

  it('a trade on the rename day keeps the old symbol (the old ticker may be reused later)', () => {
    expect(run('2025-03-01')).toEqual(['OLD']);
  });

  it('a trade after the rename keeps the old symbol', () => {
    expect(run('2025-04-01')).toEqual(['OLD']);
  });
});

describe('a sale of more than was held asks the user instead of guessing a split', () => {
  const sell = (date: string, symbol: string, units: string) =>
    tx({ date, type: 'SEL', symbol, units, gross: ['1', '33'] });
  const ask = (trades: ReturnType<typeof tx>[], ignored: string[] = []) =>
    splitQuestions([], trades, new Set(ignored)).map((q) => [q.symbol, q.sellDate, q.held, q.sold]);

  it('bought 1, sold 4: one question, no action applied', () => {
    const t = [buy('2025-01-10', 'FAKEA', '1'), sell('2025-02-12', 'FAKEA', '4')];
    expect(ask(t)).toEqual([['FAKEA', '2025-02-12', '1', '4']]);
    expect(detectCorporateActions([], t)).toEqual([]);
  });

  it('a sale of what was held, or a stock never bought, asks nothing', () => {
    expect(ask([buy('2025-01-10', 'FAKEA', '4'), sell('2025-02-12', 'FAKEA', '4')])).toEqual([]);
    expect(ask([sell('2025-02-12', 'FAKEA', '4')])).toEqual([]);
  });

  it('yes with a ratio: the split is applied from the sale day and the question is gone', () => {
    const t = [buy('2025-01-10', 'FAKEA', '1'), sell('2025-02-12', 'FAKEA', '4')];
    const ignored = new Set([answerId('FAKEA', '2025-02-12', 4)]);
    const a = detectCorporateActions([], t, ignored);
    expect(a.map((x) => [x.symbol, x.split, x.date, x.uncertain])).toEqual([
      ['FAKEA', { from: 1, to: 4 }, '2025-02-12', false],
    ]);
    expect(applyCorporateActions(t, a).splits).toHaveLength(1);
    expect(splitQuestions([], t, ignored)).toEqual([]);
  });

  it('no: nothing is applied and it is not asked again', () => {
    const t = [buy('2025-01-10', 'FAKEA', '1'), sell('2025-02-12', 'FAKEA', '4')];
    const ignored = new Set([answerId('FAKEA', '2025-02-12', 0)]);
    expect(detectCorporateActions([], t, ignored)).toEqual([]);
    expect(splitQuestions([], t, ignored)).toEqual([]);
  });

  it('a partial sale after the split (bought 2, sold 3, whatever the ratio) is asked, and answered by the user', () => {
    const t = [buy('2025-01-10', 'FAKEB', '2'), sell('2025-02-12', 'FAKEB', '3')];
    expect(ask(t)).toEqual([['FAKEB', '2025-02-12', '2', '3']]);
    expect(splitQuestions([], t, new Set([answerId('FAKEB', '2025-02-12', 4)]))).toEqual([]);
  });
});
