import ExcelJS from 'exceljs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  answerId,
  reverseAnswerId,
  applyCorporateActions,
  detectCorporateActions,
  splitQuestions,
} from '@/domain/corporateActions';
import { runLedger } from '@/domain/lots';
import { buildTaxModel } from '@/domain/tax/model';
import { DEFAULT_TAX_SETTINGS } from '@/domain/tax/types';
import { openDb, type EmidDB } from '@/db/dexie';
import { readTaxSettings, updateTaxSettings } from '@/features/tax/taxStore';
import { buildWorkbook } from '@/export/excel';
import { tx } from './domain.helpers';

/**
 * From the split question on the import screen to the gain every page reports. A fake fund FAKEA: 1 share bought for
 * 100 USD, then a 4-for-1 split the notes never mention, then 4 shares sold for 480 USD. The right gain is 380 USD;
 * without the split the ledger sees 4 shares sold out of 1 (an oversell) and matches only part of the sale.
 */

const trades = () => [
  tx({ id: 'b1', date: '2025-01-10', type: 'BUY', symbol: 'FAKEA', units: '1', gross: ['100', '3300'] }),
  tx({ id: 's1', date: '2025-02-12', type: 'SEL', symbol: 'FAKEA', units: '4', gross: ['480', '15840'] }),
];

const base = {
  movements: [],
  dividends: [],
  taxYears: [],
  draftTwoYear: false,
  today: '2026-10-05',
};

const gain = (ledger: ReturnType<typeof runLedger>) => ledger.matches.reduce((sum, m) => sum + Number(m.gainCcy), 0);

describe('answering the split question', () => {
  it('asks once, and the question is gone after the yes', () => {
    const q = splitQuestions([], trades());
    expect(q.map((x) => [x.symbol, x.sellDate, x.held, x.sold])).toEqual([['FAKEA', '2025-02-12', '1', '4']]);
    const answered = new Set([answerId(q[0]!.symbol, q[0]!.sellDate, 4)]);
    expect(splitQuestions([], trades(), answered)).toEqual([]);
  });

  it('before the answer the ledger shows an oversell', () => {
    const ledger = runLedger({ ...applyCorporateActions(trades(), []), method: 'FIFO' });
    expect(ledger.unmatched).toHaveLength(1);
  });

  it('the dashboard path: detect, apply, run the ledger: no oversell, gain 380', () => {
    const ignored = new Set([answerId('FAKEA', '2025-02-12', 4)]);
    const actions = detectCorporateActions([], trades(), ignored);
    const ledger = runLedger({ ...applyCorporateActions(trades(), actions), method: 'FIFO' });
    expect(ledger.unmatched).toEqual([]);
    expect(ledger.positions).toEqual([]);
    expect(gain(ledger)).toBeCloseTo(380, 6);
  });

  it('the tax path: the same answer through settings gives the same ledger, and "no" restores the oversell', () => {
    const yes = buildTaxModel({
      ...base,
      transactions: trades(),
      settings: { ...DEFAULT_TAX_SETTINGS, ignoredCorporateActions: [answerId('FAKEA', '2025-02-12', 4)] },
    });
    expect(yes.ledger.unmatched).toEqual([]);
    expect(gain(yes.ledger)).toBeCloseTo(380, 6);
    expect(yes.corporateActions.map((a) => [a.symbol, a.split])).toEqual([['FAKEA', { from: 1, to: 4 }]]);

    const no = buildTaxModel({
      ...base,
      transactions: trades(),
      settings: { ...DEFAULT_TAX_SETTINGS, ignoredCorporateActions: [answerId('FAKEA', '2025-02-12', 0)] },
    });
    expect(no.corporateActions).toEqual([]);
    expect(no.ledger.unmatched).toHaveLength(1);
  });

  it('the Excel path: Realized shows the 380 gain and Checks lists no oversell', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(
      await buildWorkbook({
        rows: [],
        docs: [],
        labels: {},
        readme: [],
        exportedAt: '2026-10-04T00:00:00.000Z',
        transactions: trades(),
        corporate: { statements: [], ignored: [answerId('FAKEA', '2025-02-12', 4)] },
      }),
    );
    const realized = wb.getWorksheet('Realized')!;
    expect(realized.rowCount).toBe(2);
    expect(Number(realized.getCell('H2').value)).toBeCloseTo(380, 6);
    expect(wb.getWorksheet('Checks')!.rowCount).toBe(1);
  });
});

describe('the answer is kept in the settings the import screen writes', () => {
  let db: EmidDB;
  let n = 0;
  beforeEach(async () => {
    db = openDb(`split-answer-${++n}`);
    await db.open();
  });
  afterEach(async () => {
    await db.delete();
  });

  it('survives a save and a read, and still drives the ledger', async () => {
    const id = answerId('FAKEA', '2025-02-12', 4);
    await updateTaxSettings(db, (s) => ({ ignoredCorporateActions: [...s.ignoredCorporateActions, id] }));
    const saved = await readTaxSettings(db);
    expect(saved.ignoredCorporateActions).toContain(id);
    const tax = buildTaxModel({ ...base, transactions: trades(), settings: saved });
    expect(gain(tax.ledger)).toBeCloseTo(380, 6);
  });
});

describe('the reverse split question (a stock sold out in the month it was merged)', () => {
  // FAKER: 100 shares bought for 1,000; a 10-to-1 merge the notes never mention; the 10 shares left sold for 1,200.
  const rt = () => [
    tx({ id: 'rb', date: '2025-01-10', type: 'BUY', symbol: 'FAKER', units: '100', gross: ['1000', '33000'] }),
    tx({ id: 'rs', date: '2025-02-20', type: 'SEL', symbol: 'FAKER', units: '10', gross: ['1200', '39600'] }),
  ];
  const stmt = (asOf: string, shares?: string) => ({
    asOf,
    holdings: shares
      ? [{ symbol: 'FAKER', shares, avgCostUSD: '10' }]
      : [{ symbol: 'FAKEZ', shares: '7.3', avgCostUSD: '1' }],
  });
  const statements = [stmt('2025-01-31', '100'), stmt('2025-02-28')];

  it('asks once from the statement that no longer shows the stock, and not again once answered', () => {
    const q = splitQuestions(statements, rt()).filter((x) => x.symbol === 'FAKER');
    expect(q.map((x) => [x.kind, x.answerDate, x.held, x.statementShares])).toEqual([
      ['REVERSE', '2025-02-28', '90', '0'],
    ]);
    expect(
      splitQuestions(statements, rt(), new Set([reverseAnswerId('FAKER', '2025-02-28', 10)])).filter(
        (x) => x.symbol === 'FAKER',
      ),
    ).toEqual([]);
  });

  it('does not ask for a stock whose only difference is that nothing was sold', () => {
    const noSale = rt().slice(0, 1);
    expect(splitQuestions(statements, noSale).filter((x) => x.symbol === 'FAKER')).toEqual([]);
  });

  it('yes with 10 closes the position and the gain is 200; no leaves it as it was', () => {
    const yes = new Set([reverseAnswerId('FAKER', '2025-02-28', 10)]);
    const ledger = runLedger({
      ...applyCorporateActions(rt(), detectCorporateActions(statements, rt(), yes)),
      method: 'FIFO',
    });
    expect(ledger.unmatched).toEqual([]);
    expect(ledger.positions.filter((p) => p.symbol === 'FAKER')).toEqual([]);
    expect(gain(ledger)).toBeCloseTo(200, 6);
    const no = new Set([reverseAnswerId('FAKER', '2025-02-28', 0)]);
    const before = runLedger({
      ...applyCorporateActions(rt(), detectCorporateActions(statements, rt(), no)),
      method: 'FIFO',
    });
    expect(before.positions.filter((p) => p.symbol === 'FAKER')).not.toEqual([]);
  });
});

describe('answers next to what the statements already show', () => {
  const t = (id: string, date: string, type: 'BUY' | 'SEL', units: string) =>
    tx({ id, date, type, symbol: 'FAKEX', units, gross: ['100', '3300'] });
  const st = (asOf: string, shares: string) => ({ asOf, holdings: [{ symbol: 'FAKEX', shares, avgCostUSD: '1' }] });

  it('a yes-answer is not applied twice when a statement reads the same oversell as a split', () => {
    // A 2-for-1 split in February: 10 bought, 12 sold, 12 bought; the statements show 10, 8, 20.
    const trades = [
      t('x1', '2025-01-10', 'BUY', '10'),
      t('x2', '2025-02-12', 'SEL', '12'),
      t('x3', '2025-03-05', 'BUY', '12'),
    ];
    const statements = [st('2025-01-31', '10'), st('2025-02-28', '8'), st('2025-03-31', '20')];
    const ignored = new Set([answerId('FAKEX', '2025-02-12', 2)]);
    const ledger = runLedger({
      ...applyCorporateActions(trades, detectCorporateActions(statements, trades, ignored)),
      method: 'FIFO',
    });
    expect(ledger.unmatched).toEqual([]);
    expect(ledger.positions.find((p) => p.symbol === 'FAKEX')?.units).toBe('20');
  });

  it('two sales on one day are one question, and the answer has to cover both', () => {
    const trades = [
      t('y1', '2025-01-10', 'BUY', '1'),
      t('y2', '2025-02-12', 'SEL', '3'),
      t('y3', '2025-02-12', 'SEL', '3'),
    ];
    const q = splitQuestions([], trades);
    expect(q.map((x) => [x.held, x.sold])).toEqual([['1', '6']]);
  });
});

describe('the ratio the next statement allows', () => {
  const t = (id: string, date: string, type: 'BUY' | 'SEL', units: string) =>
    tx({ id, date, type, symbol: 'FAKEW', units, gross: ['100', '3300'] });
  const trades = [t('w1', '2025-01-10', 'BUY', '2'), t('w2', '2025-02-12', 'SEL', '3')];
  const st = (shares: string) => ({ asOf: '2025-02-28', holdings: [{ symbol: 'FAKEW', shares, avgCostUSD: '1' }] });

  it('is the one ratio that leaves the statement count (bought 2, sold 3, 1 left: 2 became 4, not 3)', () => {
    // 2 * n - 3 = 1 -> n = 2
    expect(splitQuestions([st('1')], trades)[0]?.expectedTo).toBe(2);
  });
  it('is not enforced without a statement, or when the sum is not a whole ratio', () => {
    expect(splitQuestions([], trades)[0]?.expectedTo).toBeUndefined();
    expect(splitQuestions([st('1.5')], trades)[0]?.expectedTo).toBeUndefined();
  });
  it('counts two sales on the sale day once', () => {
    const two = [
      t('w1', '2025-01-10', 'BUY', '2'),
      t('w2', '2025-02-12', 'SEL', '3'),
      t('w3', '2025-02-12', 'SEL', '3'),
    ];
    // 2 * n - 6 = 2 -> n = 4
    expect(splitQuestions([st('2')], two)[0]?.expectedTo).toBe(4);
  });
});
