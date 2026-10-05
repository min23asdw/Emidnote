import { describe, expect, it } from 'vitest';
import {
  actionId,
  adjustForCorporateActions,
  applyCorporateActions,
  detectCorporateActions,
  type CorporateAction,
} from '@/domain/corporateActions';
import { runLedger } from '@/domain/lots';
import { buildTaxModel } from '@/domain/tax/model';
import { DEFAULT_TAX_SETTINGS } from '@/domain/tax/types';
import { tx } from './domain.helpers';

const stmt = (asOf: string, rows: [string, string][]) => ({
  asOf,
  holdings: rows.map(([symbol, shares]) => ({ symbol, shares, avgCostUSD: '1' })),
});
const buy = (date: string, symbol: string, units: string, usd: string) =>
  tx({ date, type: 'BUY', symbol, units, gross: [usd, String(Number(usd) * 33)] });
const sell = (date: string, symbol: string, units: string, usd: string) =>
  tx({ date, type: 'SEL', symbol, units, gross: [usd, String(Number(usd) * 33)] });

const action = (a: Partial<CorporateAction> & Pick<CorporateAction, 'kind' | 'symbol' | 'date'>): CorporateAction => ({
  id: 'x',
  window: { from: '2025-01-31', to: a.date },
  uncertain: false,
  ...a,
});

describe('applying corporate actions to the ledger input', () => {
  it('a rename moves earlier trades under the new symbol; a split lands in the book its trades end up in', () => {
    const trades = [buy('2025-01-10', 'OLD', '70', '70'), buy('2025-03-10', 'NEW', '1', '5')];
    const adj = applyCorporateActions(trades, [
      action({ kind: 'SPLIT', symbol: 'OLD', split: { from: 35, to: 1 }, date: '2025-02-15' }),
      action({ kind: 'RENAME', symbol: 'OLD', newSymbol: 'NEW', date: '2025-03-01' }),
    ]);
    expect(adj.transactions.map((t) => t.symbol)).toEqual(['NEW', 'NEW']);
    expect(trades[0]!.symbol).toBe('OLD'); // copied, never changed
    expect(adj.splits.map((x) => [x.symbol, x.date, Number(x.ratio).toFixed(6)])).toEqual([
      ['NEW', '2025-02-15', '0.028571'],
    ]);
    const ledger = runLedger({ ...adj, method: 'FIFO' });
    expect(ledger.positions.map((p) => [p.symbol, Number(p.units).toFixed(7), p.costBasisCcy])).toEqual([
      ['NEW', '3.0000000', '75'],
    ]);
  });

  it('renames chain in date order and leave Thai trades alone', () => {
    const th = tx({ date: '2025-01-01', type: 'BUY', symbol: 'A', units: '1', gross: ['1', '1'], market: 'TH' });
    const adj = applyCorporateActions(
      [buy('2025-01-01', 'A', '1', '1'), th],
      [
        action({ kind: 'RENAME', symbol: 'B', newSymbol: 'C', date: '2025-06-01' }),
        action({ kind: 'RENAME', symbol: 'A', newSymbol: 'B', date: '2025-03-01' }),
      ],
    );
    expect(adj.transactions.map((t) => [t.market, t.symbol])).toEqual([
      ['OFFSHORE', 'C'],
      ['TH', 'A'],
    ]);
  });
});

describe('detecting corporate actions from the statements', () => {
  it('a reverse split: cost per share follows, and a later sale uses the new count', () => {
    const trades = [buy('2025-01-10', 'REV', '100', '100'), sell('2025-03-10', 'REV', '1', '30')];
    const statements = [stmt('2025-01-31', [['REV', '100']]), stmt('2025-02-28', [['REV', '2']])];
    const adj = adjustForCorporateActions(statements, trades);
    expect(adj.actions).toEqual([
      {
        id: 'SPLIT|REV|50:1|2025-02-28',
        kind: 'SPLIT',
        symbol: 'REV',
        split: { from: 50, to: 1 },
        date: '2025-02-28',
        window: { from: '2025-01-31', to: '2025-02-28' },
        uncertain: false,
      },
    ]);
    const ledger = runLedger({ ...adj, method: 'FIFO' });
    // one post-split share of two costs half of the $100 paid, not 1/100 of it
    expect(ledger.matches[0]).toMatchObject({ units: '1', costCcy: '50' });
    expect(ledger.unmatched).toEqual([]);
  });

  it('a trade inside the window decides the effective date', () => {
    // 20 shares, 10 sold on 5 Feb, then a 1:10 reverse split: the statement shows 1. Dating the split before the
    // sale would leave 2 − 10 shares, so the later day is the one that fits.
    const trades = [buy('2025-01-10', 'S', '20', '20'), sell('2025-02-05', 'S', '10', '10')];
    const statements = [stmt('2025-01-31', [['S', '20']]), stmt('2025-02-28', [['S', '1']])];
    expect(detectCorporateActions(statements, trades).map((a) => [a.date, a.uncertain])).toEqual([
      ['2025-02-28', false],
    ]);
    // a buy after the split would not fit the month-end ratio, so the month end itself is the date that fits
    const more = [...trades, buy('2025-02-06', 'S', '0.5', '1')];
    const r = detectCorporateActions([stmt('2025-01-31', [['S', '20']]), stmt('2025-02-28', [['S', '1.05']])], more);
    expect(r.map((a) => [a.split, a.date, a.uncertain])).toEqual([[{ from: 10, to: 1 }, '2025-02-28', false]]);
  });

  it('a rename with a sale after it: the sale finds its purchase (no oversell)', () => {
    const trades = [buy('2025-01-10', 'RVYL', '2', '20'), sell('2025-04-10', 'RTB', '2', '30')];
    const statements = [stmt('2025-01-31', [['RVYL', '2']]), stmt('2025-02-28', [['RTB', '2']])];
    const before = runLedger({ transactions: trades, method: 'FIFO' });
    expect(before.unmatched).toHaveLength(1);
    const adj = adjustForCorporateActions(statements, trades);
    expect(adj.actions.map((a) => [a.kind, a.symbol, a.newSymbol, a.date])).toEqual([
      ['RENAME', 'RVYL', 'RTB', '2025-02-28'],
    ]);
    const after = runLedger({ ...adj, method: 'FIFO' });
    expect(after.unmatched).toEqual([]);
    expect(after.matches[0]).toMatchObject({ costCcy: '20', proceedsCcy: '30' });
  });

  it('actions the user turned off are left out', () => {
    const trades = [buy('2025-01-10', 'REV', '100', '100')];
    const statements = [stmt('2025-01-31', [['REV', '100']]), stmt('2025-02-28', [['REV', '2']])];
    const [a] = detectCorporateActions(statements, trades);
    expect(detectCorporateActions(statements, trades, new Set([a!.id]))).toEqual([]);
    expect(actionId({ kind: 'GONE', symbol: 'X', shares: '1', from: 'a', to: 'b' })).toBe('GONE|b');
  });
});

describe('tax model with corporate actions', () => {
  const base = {
    movements: [],
    dividends: [],
    taxYears: [],
    draftTwoYear: false,
    today: '2026-10-05',
  };
  const statements = [
    {
      documentId: 'm1',
      asOf: '2025-01-31',
      dividendsToDateUSD: '0',
      dividendsToDateTHB: '0',
      holdings: [{ symbol: 'RVYL', shares: '2', avgCostUSD: '10' }],
    },
    {
      documentId: 'm2',
      asOf: '2025-02-28',
      dividendsToDateUSD: '0',
      dividendsToDateTHB: '0',
      holdings: [{ symbol: 'RTB', shares: '2', avgCostUSD: '10' }],
    },
  ];
  const transactions = [buy('2025-01-10', 'RVYL', '2', '20'), sell('2025-04-10', 'RTB', '2', '30')];

  it('applies them by default and lists them; turning one off restores the oversell', () => {
    const on = buildTaxModel({ ...base, transactions, statements, settings: DEFAULT_TAX_SETTINGS });
    expect(on.corporateActions).toHaveLength(1);
    expect(on.ledger.unmatched).toEqual([]);
    const off = buildTaxModel({
      ...base,
      transactions,
      statements,
      settings: { ...DEFAULT_TAX_SETTINGS, ignoredCorporateActions: [on.corporateActions[0]!.id] },
    });
    expect(off.corporateActions).toEqual([]);
    expect(off.ledger.unmatched).toHaveLength(1);
  });

  it('the memo keeps one ledger per set of turned-off actions', () => {
    const memo = new Map<string, unknown>();
    const a = buildTaxModel({ ...base, transactions, statements, settings: DEFAULT_TAX_SETTINGS }, memo);
    const b = buildTaxModel(
      { ...base, transactions, statements, settings: { ...DEFAULT_TAX_SETTINGS, ignoredCorporateActions: ['x'] } },
      memo,
    );
    expect(a.ledger).not.toBe(b.ledger);
    expect(buildTaxModel({ ...base, transactions, statements, settings: DEFAULT_TAX_SETTINGS }, memo).ledger).toBe(
      a.ledger,
    );
  });
});
