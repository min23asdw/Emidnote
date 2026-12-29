import ExcelJS from 'exceljs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  answerId,
  reverseAnswerId,
  splitDayRange,
  splitFit,
  applyCorporateActions,
  detectCorporateActions,
  splitQuestions,
} from '@/domain/corporateActions';
import { runLedger } from '@/domain/lots';
import { unrealized } from '@/domain/pnl';
import { buildTaxModel } from '@/domain/tax/model';
import { DEFAULT_TAX_SETTINGS } from '@/domain/tax/types';
import { openDb, type EmidDB } from '@/db/dexie';
import { readTaxSettings, updateTaxSettings } from '@/features/tax/taxStore';
import { buildWorkbook } from '@/export/excel';
import { pendingSplitQuestions } from '@/features/import/pendingSplits';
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

describe('the day the split took effect', () => {
  // FAKES: 10 bought, a 3-for-1 split on 2025-03-10, 4 bought after it, then all 34 sold (30 + 4).
  const t = (id: string, date: string, type: 'BUY' | 'SEL', units: string) =>
    tx({ id, date, type, symbol: 'FAKES', units, gross: ['100', '3300'] });
  const trades = [
    t('s1', '2025-01-10', 'BUY', '10'),
    t('s2', '2025-04-02', 'BUY', '4'),
    t('s3', '2025-05-20', 'SEL', '34'),
  ];
  const gainWith = (ignored: string[]) => {
    const ledger = runLedger({
      ...applyCorporateActions(trades, detectCorporateActions([], trades, new Set(ignored))),
      method: 'FIFO',
    });
    return { ledger, held: ledger.positions.filter((p) => p.symbol === 'FAKES') };
  };

  it('asks for the day only when there is more than one trade day before the sale', () => {
    const q = splitQuestions([], trades)[0]!;
    expect(splitDayRange(q)).toEqual({ min: '2025-01-10', max: '2025-05-20' });
    const single = [t('a', '2025-01-10', 'BUY', '1'), t('b', '2025-02-12', 'SEL', '4')];
    expect(splitDayRange(splitQuestions([], single)[0]!)).toBeNull();
  });

  it('a purchase made after the split is not multiplied: 3 from the real day sells everything, nothing is left', () => {
    const { ledger, held } = gainWith([answerId('FAKES', '2025-05-20', 3, '2025-03-10')]);
    expect(ledger.unmatched).toEqual([]);
    expect(held).toEqual([]);
  });

  it('dated at the sale day, as before, it multiplies the later purchase too and leaves shares that were never held', () => {
    const { held } = gainWith([answerId('FAKES', '2025-05-20', 3)]);
    expect(held.map((p) => p.units)).toEqual(['8']);
  });

  it('the card check sees it: the wrong day over-counts, the right day matches the sale exactly', () => {
    const q = splitQuestions([], trades)[0]!;
    expect(splitFit(q, 3, '2025-05-20')).toMatchObject({ before: '42', enough: true });
    expect(splitFit(q, 3, '2025-03-10')).toMatchObject({ before: '34', enough: true });
    expect(splitFit(q, 2, '2025-03-10')).toMatchObject({ before: '24', enough: false });
  });

  it('with a statement after the sale, the ratio is fixed by the day (and the day by the ratio)', () => {
    const st = { asOf: '2025-05-31', holdings: [{ symbol: 'FAKEX', shares: '1', avgCostUSD: '1' }] };
    const q = splitQuestions([st], trades)[0]!;
    // nothing of FAKES is on the statement: 34 shares have to be sold exactly, so 3 from the right day and no other
    expect(splitFit(q, 3, '2025-03-10')?.expectedTo).toBe(3);
    expect(splitFit(q, 3, '2025-05-20')?.expectedTo).toBeUndefined();
  });

  it('an old-style answer (no day) still reads as the sale day', () => {
    expect(answerId('FAKES', '2025-05-20', 3)).toBe('ANSWER|FAKES|2025-05-20|3');
    expect(answerId('FAKES', '2025-05-20', 3, '2025-03-10')).toBe('ANSWER|FAKES|2025-05-20|3|2025-03-10');
  });
});

/**
 * The invariant that would have caught the "everything is multiplied" bug: for every ratio and every day the user can
 * pick, what the card previews (`splitFit`) must equal what the ledger really ends up holding. A preview that
 * disagrees with the ledger lets a wrong answer through with a green hint.
 */
describe('the card preview agrees with the ledger for every ratio and day', () => {
  const cases: { pre: number[]; post: number[]; sell: number }[] = [
    { pre: [10], post: [4], sell: 34 },
    { pre: [10], post: [4, 3], sell: 36 },
    { pre: [5, 5], post: [4], sell: 34 },
    { pre: [10], post: [], sell: 25 },
    { pre: [2], post: [6], sell: 12 },
  ];
  const ratios = [2, 3, 4, 6];
  const t = (id: string, date: string, type: 'BUY' | 'SEL', units: number) =>
    tx({ id, date, type, symbol: 'FAKEP', units: String(units), gross: ['100', '3300'] });

  for (const c of cases) {
    it(`pre ${c.pre.join('+')}, post ${c.post.join('+')}, sell ${c.sell}`, () => {
      const trades = [
        ...c.pre.map((u, i) => t(`p${i}`, `2025-01-${10 + i}`, 'BUY', u)),
        ...c.post.map((u, i) => t(`q${i}`, `2025-04-${10 + i}`, 'BUY', u)),
        t('z', '2025-06-20', 'SEL', c.sell),
      ];
      const q = splitQuestions([], trades)[0];
      if (!q) return; // no oversell on the raw notes, nothing is asked
      const days = [...new Set([...trades.map((x) => x.tradeDate)])].filter((d) => d <= q.sellDate);
      for (const to of ratios) {
        for (const day of days) {
          const fit = splitFit(q, to, day);
          const ledger = runLedger({
            ...applyCorporateActions(
              trades,
              detectCorporateActions([], trades, new Set([answerId('FAKEP', q.sellDate, to, day)])),
            ),
            method: 'FIFO',
          });
          const left = ledger.positions.filter((p) => p.symbol === 'FAKEP').reduce((s, p) => s + Number(p.units), 0);
          const oversold = ledger.unmatched.reduce((s, u) => s + Number(u.units), 0);
          const before = fit ? Number(fit.before) : null;
          if (before !== null && fit!.enough) {
            expect(oversold).toBeCloseTo(0, 6);
            expect(left).toBeCloseTo(before - Number(q.sold), 6);
          } else if (before !== null) {
            expect(oversold).toBeCloseTo(Number(q.sold) - before, 6);
          }
        }
      }
    });
  }
});

describe('answers saved before the split day existed', () => {
  const t = (id: string, date: string, type: 'BUY' | 'SEL', units: string) =>
    tx({ id, date, type, symbol: 'FAKEL', units, gross: ['100', '3300'] });
  const trades = [
    t('l1', '2025-01-10', 'BUY', '10'),
    t('l2', '2025-04-02', 'BUY', '4'),
    t('l3', '2025-05-20', 'SEL', '34'),
  ];
  const old = 'ANSWER|FAKEL|2025-05-20|3';

  it('is asked again, and stays applied until the user answers', () => {
    const q = splitQuestions([], trades, new Set([old]));
    expect(q).toHaveLength(1);
    expect(q[0]).toMatchObject({ symbol: 'FAKEL', redo: old });
    const ledger = runLedger({
      ...applyCorporateActions(trades, detectCorporateActions([], trades, new Set([old]))),
      method: 'FIFO',
    });
    expect(ledger.unmatched).toEqual([]);
  });

  it('is not asked again once nothing can be mixed up (one trade day) or once it carries a day', () => {
    const one = [t('a', '2025-01-10', 'BUY', '10'), t('b', '2025-02-20', 'SEL', '30')];
    expect(splitQuestions([], one, new Set(['ANSWER|FAKEL|2025-02-20|3']))).toEqual([]);
    expect(splitQuestions([], trades, new Set([answerId('FAKEL', '2025-05-20', 3, '2025-03-10')]))).toEqual([]);
  });
});

describe('the Excel file after a dated answer', () => {
  it('Lots, Realized and Positions use the split on its day; a Splits sheet says what was applied', async () => {
    const trades = [
      tx({ id: 'b1', date: '2025-01-10', type: 'BUY', symbol: 'FAKEX', units: '10', gross: ['840', '27720'] }),
      tx({ id: 'b2', date: '2025-04-02', type: 'BUY', symbol: 'FAKEX', units: '4', gross: ['110', '3630'] }),
      tx({ id: 's1', date: '2025-05-20', type: 'SEL', symbol: 'FAKEX', units: '5', gross: ['145', '4785'] }),
    ];
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(
      await buildWorkbook({
        rows: [],
        docs: [],
        labels: {},
        readme: [],
        exportedAt: '2026-10-04T00:00:00.000Z',
        transactions: trades,
        corporate: { statements: [], ignored: [answerId('FAKEX', '2025-05-20', 3, '2025-03-10')] },
      }),
    );
    // Lot 1: 10 bought -> 30 after the split, 5 sold (cost 5 x 28 = 140, gain 5); lot 2: the 4 bought after the split.
    const lots = wb.getWorksheet('Lots')!;
    expect([lots.getCell('E2').value, lots.getCell('F2').value, lots.getCell('E3').value]).toEqual([30, 25, 4]);
    expect(Number(wb.getWorksheet('Realized')!.getCell('H2').value)).toBeCloseTo(5, 6);
    expect(wb.getWorksheet('Positions')!.getCell('D2').value).toBe(29);
    const splits = wb.getWorksheet('Splits')!;
    expect([
      splits.getCell('A2').value,
      splits.getCell('C2').value,
      splits.getCell('D2').value,
      splits.getCell('E2').value,
    ]).toEqual(['FAKEX', '2025-03-10', 1, 3]);
    expect(splits.getCell('F2').value).toBe('confirmed by you');
  });

  it('no Splits sheet when nothing was applied', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(
      await buildWorkbook({
        rows: [],
        docs: [],
        labels: {},
        readme: [],
        exportedAt: '2026-10-04T00:00:00.000Z',
        transactions: [
          tx({ id: 'x', date: '2025-01-10', type: 'BUY', symbol: 'FAKEN', units: '1', gross: ['1', '33'] }),
        ],
        corporate: { statements: [], ignored: [] },
      }),
    );
    expect(wb.getWorksheet('Splits')).toBeUndefined();
  });
});

describe('unrealized value after a split: prices quoted before it are in old shares', () => {
  // FAKEU: 10 bought for 840 (84 each), a 3-for-1 split on 2025-03-10: 30 shares worth 28 each.
  const bought = [
    tx({ id: 'u1', date: '2025-01-10', type: 'BUY', symbol: 'FAKEU', units: '10', gross: ['840', '27720'] }),
  ];
  const ledger = runLedger({
    transactions: bought,
    method: 'FIFO',
    splits: [{ market: 'OFFSHORE', symbol: 'FAKEU', date: '2025-03-10', ratio: '3' }],
  });
  const pos = ledger.positions[0]!;

  it('the last own price follows the shares', () => {
    expect(pos.units).toBe('30');
    expect(Number(pos.lastPrice)).toBeCloseTo(28, 6);
    expect(Number(unrealized(ledger.positions, {}, ledger.splits)[0]!.unrealizedCcy)).toBeCloseTo(0, 6);
  });

  it('a statement price from before the split is divided by the ratio, one from after it is not', () => {
    const before = unrealized(
      ledger.positions,
      { statement: { FAKEU: { price: '90', asOf: '2025-02-28' } } },
      ledger.splits,
    )[0]!;
    expect(Number(before.price)).toBeCloseTo(30, 6);
    expect(Number(before.marketValueCcy)).toBeCloseTo(900, 6);
    const after = unrealized(
      ledger.positions,
      { statement: { FAKEU: { price: '31', asOf: '2025-03-31' } } },
      ledger.splits,
    )[0]!;
    expect(Number(after.price)).toBe(31);
    expect(Number(after.marketValueCcy)).toBeCloseTo(930, 6);
  });

  it('a market close on the split day itself is already in new shares; the Friday before is not', () => {
    const run = (asOf: string, price: string) =>
      Number(unrealized(ledger.positions, { market: { FAKEU: { price, asOf } } }, ledger.splits)[0]!.price);
    expect(run('2025-03-07', '87')).toBeCloseTo(29, 6);
    expect(run('2025-03-10', '29')).toBeCloseTo(29, 6);
  });

  it('without the splits the old behaviour is unchanged (callers that pass none)', () => {
    expect(
      Number(unrealized(ledger.positions, { statement: { FAKEU: { price: '90', asOf: '2025-02-28' } } })[0]!.price),
    ).toBe(90);
  });
});

describe('a split day that equals the sale day is still a dated answer', () => {
  const t = (id: string, date: string, type: 'BUY' | 'SEL', units: string) =>
    tx({ id, date, type, symbol: 'FAKED', units, gross: ['100', '3300'] });
  const trades = [
    t('d1', '2025-01-10', 'BUY', '10'),
    t('d2', '2025-02-01', 'BUY', '5'),
    t('d3', '2025-05-20', 'SEL', '45'),
  ];
  it('is written with its day, so it is not mistaken for an old answer and asked again', () => {
    const id = answerId('FAKED', '2025-05-20', 3, '2025-05-20');
    expect(id).toBe('ANSWER|FAKED|2025-05-20|3|2025-05-20');
    expect(splitQuestions([], trades, new Set([id]))).toEqual([]);
  });
});

describe('what the nav badge, the Dashboard banner and the Excel export count', () => {
  const t = (id: string, date: string, type: 'BUY' | 'SEL', units: string) =>
    tx({ id, date, type, symbol: 'FAKEN', units, gross: ['100', '3300'] });
  const trades = [
    t('n1', '2025-01-10', 'BUY', '10'),
    t('n2', '2025-04-02', 'BUY', '5'),
    t('n3', '2025-05-20', 'SEL', '45'),
  ];

  it('an open question counts, and stops counting once it is answered with a split day', () => {
    expect(pendingSplitQuestions([], trades, [])).toHaveLength(1);
    expect(pendingSplitQuestions([], trades, [answerId('FAKEN', '2025-05-20', 3, '2025-03-10')])).toHaveLength(0);
  });

  it('an answer saved by an older build (no split day, several purchase days) counts again', () => {
    expect(pendingSplitQuestions([], trades, ['ANSWER|FAKEN|2025-05-20|3'])).toHaveLength(1);
  });

  it('a manually excluded or Thai trade is not counted', () => {
    const th = { ...t('n4', '2025-01-10', 'BUY', '1'), market: 'TH' as const };
    expect(pendingSplitQuestions([], [th], [])).toHaveLength(0);
  });

  it('the Excel file lists the open questions on a first sheet, and has none when nothing is open', async () => {
    const make = async (pendingSplits?: {
      note: string;
      rows: { symbol: string; date: string; kind: 'SPLIT' | 'REVERSE' }[];
    }) => {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(
        await buildWorkbook({
          rows: [],
          docs: [],
          labels: {},
          readme: [],
          exportedAt: '2026-10-04T00:00:00.000Z',
          transactions: trades,
          corporate: { statements: [], ignored: [] },
          ...(pendingSplits ? { pendingSplits } : {}),
        }),
      );
      return wb;
    };
    const wb = await make({ note: 'unanswered', rows: [{ symbol: 'FAKEN', date: '2025-05-20', kind: 'SPLIT' }] });
    expect(wb.worksheets[0]!.name).toBe('Pending');
    expect(wb.getWorksheet('Pending')!.getCell('A2').value).toBe('FAKEN');
    expect(wb.getWorksheet('Pending')!.getCell('D1').value).toBe('unanswered');
    expect((await make()).getWorksheet('Pending')).toBeUndefined();
  });
});
