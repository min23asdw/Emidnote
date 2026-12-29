import { describe, expect, it } from 'vitest';
import {
  answerId,
  reverseAnswerId,
  applyCorporateActions,
  detectCorporateActions,
  parseRatioKey,
  ratioKeyFromText,
  splitAccepts,
  splitFit,
  splitQuestions,
} from '@/domain/corporateActions';
import { runLedger } from '@/domain/lots';
import { tx } from './domain.helpers';

/**
 * Every split / reverse-split situation we know of, and whether the app catches it. "caught" cases assert the right
 * result; "NOT caught" cases assert today's limit, so a change that fixes one fails here and must move it up.
 * Fake tickers only.
 */
const buy = (id: string, symbol: string, date: string, units: string, total: string) =>
  tx({ id, date, type: 'BUY', symbol, units, gross: [total, total] });
const sell = (id: string, symbol: string, date: string, units: string, total: string) =>
  tx({ id, date, type: 'SEL', symbol, units, gross: [total, total] });

const ledger = (trades: ReturnType<typeof tx>[], ignored: string[]) => {
  const r = runLedger({
    ...applyCorporateActions(trades, detectCorporateActions([], trades, new Set(ignored))),
    method: 'FIFO',
  });
  return {
    unmatched: r.unmatched.reduce((s, u) => s + Number(u.units), 0),
    left: r.positions.reduce((s, p) => s + Number(p.units), 0),
    gain: r.matches.reduce((s, m) => s + Number(m.gainCcy), 0),
  };
};

describe('caught', () => {
  it('1 bought before, sold after, within one month (oversell): asks, and the answer fixes cost', () => {
    const t = [buy('a', 'FAKE1', '2025-01-10', '10', '840'), sell('b', 'FAKE1', '2025-01-25', '30', '870')];
    expect(splitQuestions([], t)).toHaveLength(1);
    const r = ledger(t, [answerId('FAKE1', '2025-01-25', 3)]);
    expect(r.unmatched).toBe(0);
    expect(r.gain).toBeCloseTo(30, 6);
  });

  it('2 a purchase after the split is not multiplied (the SCHD report)', () => {
    const t = [
      buy('a', 'FAKE2', '2025-01-10', '10', '840'),
      buy('b', 'FAKE2', '2025-04-02', '4', '110'),
      sell('c', 'FAKE2', '2025-05-20', '34', '950'),
    ];
    const r = ledger(t, [answerId('FAKE2', '2025-05-20', 3, '2025-03-10')]);
    expect(r.unmatched).toBe(0);
    expect(r.left).toBe(0);
  });

  it('3 a split that is not a whole number: 3 for 2 (1.5)', () => {
    expect(ratioKeyFromText('3/2')).toBe('3/2');
    expect(ratioKeyFromText('1.5')).toBe('3/2');
    expect(ratioKeyFromText('1.25')).toBe('5/4');
    expect(ratioKeyFromText('4/2')).toBe('2');
    expect(ratioKeyFromText('1')).toBeNull();
    expect(ratioKeyFromText('0.5')).toBeNull();
    expect(parseRatioKey('3/2')).toEqual({ from: 2, to: 3 });
    const t = [buy('a', 'FAKE3', '2025-01-10', '10', '1500'), sell('b', 'FAKE3', '2025-02-20', '15', '1500')];
    expect(splitQuestions([], t)).toHaveLength(1);
    const r = ledger(t, [answerId('FAKE3', '2025-02-20', '3/2')]);
    expect(r.unmatched).toBe(0);
    expect(r.left).toBe(0);
  });

  it('4 split, then a partial sale that does not exceed the holding: asked from the price', () => {
    const t = [buy('a', 'FAKE4', '2025-01-10', '10', '840'), sell('b', 'FAKE4', '2025-04-02', '5', '145')];
    const q = splitQuestions([], t);
    expect(q).toHaveLength(1);
    expect(q[0]!.partial).toBeDefined();
    // 84 / 3 = 28 against 29 sold: accepted. 84 / 2 = 42 against 29: not.
    expect(splitAccepts(q[0]!, 3, q[0]!.sellDate)).toBe(true);
    expect(splitAccepts(q[0]!, 2, q[0]!.sellDate)).toBe(false);
    const r = ledger(t, [answerId('FAKE4', '2025-04-02', 3)]);
    expect(r.left).toBe(25);
    expect(r.gain).toBeCloseTo(145 - 5 * 28, 6);
  });

  it('4b an ordinary 20% loss is not asked about', () => {
    const t = [buy('a', 'FAKE4B', '2025-01-10', '10', '1000'), sell('b', 'FAKE4B', '2025-04-02', '5', '400')];
    expect(splitQuestions([], t)).toEqual([]);
  });

  it('4c a split on record between the buy and the sale raises the question even at a normal price', () => {
    const t = [buy('a', 'FAKE4C', '2025-01-10', '10', '1000'), sell('b', 'FAKE4C', '2025-04-02', '5', '475')];
    expect(splitQuestions([], t)).toEqual([]);
    const q = splitQuestions([], t, new Set(), [{ symbol: 'FAKE4C', date: '2025-03-01' }]);
    expect(q).toHaveLength(1);
    expect(q[0]!.partial?.known).toBe(true);
    // 2 for 1 puts the old price at 50 against 95: the price check rejects it, so only the statement or a fit would pass.
    expect(splitAccepts(q[0]!, 2, '2025-03-01')).toBe(false);
  });

  it('5 a split answered with a statement after the sale must match the statement', () => {
    const t = [buy('a', 'FAKE5', '2025-01-10', '10', '840'), sell('b', 'FAKE5', '2025-01-25', '30', '870')];
    const st = { asOf: '2025-01-31', holdings: [{ symbol: 'FAKE5', shares: '10', avgCostUSD: '1' }] };
    const q = splitQuestions([st], t)[0]!;
    expect(splitFit(q, 4, '2025-01-25')?.expectedTo).toBe(4);
    expect(splitAccepts(q, 4, '2025-01-25')).toBe(true);
    expect(splitAccepts(q, 5, '2025-01-25')).toBe(false);
  });
});

describe('caught: reverse splits that are not whole numbers', () => {
  it('3 old shares became 2 (3/2), then all 8 sold: the stock is gone from the next statement', () => {
    const t = [buy('a', 'FAKER2', '2025-01-10', '12', '1200'), sell('b', 'FAKER2', '2025-02-10', '8', '1200')];
    // The statements of both month ends exist; the second no longer lists FAKER2 (4 phantom shares in the ledger).
    const st = [
      { asOf: '2025-01-31', holdings: [{ symbol: 'FAKER2', shares: '12', avgCostUSD: '100' }] },
      { asOf: '2025-02-28', holdings: [{ symbol: 'FAKEZZ', shares: '7.3', avgCostUSD: '1' }] },
    ];
    const q = splitQuestions(st, t);
    expect(q).toHaveLength(1);
    expect(q[0]!.kind).toBe('REVERSE');
    const ids = [reverseAnswerId('FAKER2', '2025-02-28', '3/2')];
    const adj = applyCorporateActions(t, detectCorporateActions(st, t, new Set(ids)));
    const r = runLedger({ ...adj, method: 'FIFO' });
    expect(r.positions.filter((p) => p.symbol === 'FAKER2')).toEqual([]);
    expect(splitQuestions(st, t, new Set(ids))).toEqual([]);
  });
});

describe('caught: a ratio that is not exact in decimals', () => {
  it('4/3 on 10 shares leaves no crumb after selling 13.333333 (the note prints 6 decimals)', () => {
    const t = [buy('a', 'FAKE43', '2025-01-10', '10', '1000'), sell('b', 'FAKE43', '2025-02-20', '13.333333', '1400')];
    const r = ledger(t, [answerId('FAKE43', '2025-02-20', '4/3')]);
    expect(r.unmatched).toBe(0);
    expect(r.left).toBeLessThan(0.000002);
  });
});

describe('caught: sold out before month end, with a purchase after the split', () => {
  // 10 bought at 84, a 3-for-1 split on 2025-03-10, 4 bought at 28, then 5 sold at 29: FIFO sells the 84 lot.
  const t = [
    buy('a', 'FAKEL', '2025-01-10', '10', '840'),
    buy('b', 'FAKEL', '2025-04-02', '4', '112'),
    sell('c', 'FAKEL', '2025-04-20', '5', '145'),
  ];

  it('is asked from the lot that would be sold, not the last purchase', () => {
    const q = splitQuestions([], t);
    expect(q).toHaveLength(1);
    expect(q[0]!.partial?.buyPrice).toBe('84');
  });
  it('the answer with the split day fixes the false loss', () => {
    const without = ledger(t, []);
    expect(without.gain).toBeCloseTo(145 - 5 * 84, 6);
    const fixed = ledger(t, [answerId('FAKEL', '2025-04-20', 3, '2025-03-10')]);
    expect(fixed.gain).toBeCloseTo(145 - 5 * 28, 6);
    expect(fixed.left).toBe(29);
  });
  it('an ordinary sale of the newer lot is not asked', () => {
    const u = [t[0]!, t[1]!, sell('d', 'FAKEL', '2025-04-20', '12', '1200')];
    // 10 old at 84 sold at 100: no common ratio, and the 4 new lot is not reached
    expect(splitQuestions([], u)).toEqual([]);
  });
});

describe('caught: a purchase after a reverse split is not divided', () => {
  // 100 bought, a 10-for-1 reverse split in February (in no note), 5 bought on 02-20 (at the new price), 3 sold on 02-25.
  const t = [
    buy('a', 'FAKERV', '2025-01-10', '100', '1000'),
    buy('b', 'FAKERV', '2025-02-20', '5', '500'),
    sell('c', 'FAKERV', '2025-02-25', '3', '330'),
  ];
  const st = [
    { asOf: '2025-01-31', holdings: [{ symbol: 'FAKERV', shares: '100', avgCostUSD: '10' }] },
    { asOf: '2025-02-28', holdings: [{ symbol: 'FAKERV', shares: '12', avgCostUSD: '100' }] },
  ];
  it('the statement count fixes the day, so only the 100 are divided: 10 + 5 - 3 = 12', () => {
    const ids = [reverseAnswerId('FAKERV', '2025-02-28', 10)];
    const adj = applyCorporateActions(t, detectCorporateActions(st, t, new Set(ids)));
    const r = runLedger({ ...adj, method: 'FIFO' });
    expect(r.positions.reduce((s, p) => s + Number(p.units), 0)).toBeCloseTo(12, 6);
    const a = detectCorporateActions(st, t, new Set(ids)).find((x) => x.id.startsWith('REVERSE'));
    expect(a?.uncertain).toBe(false);
    expect(a!.date <= '2025-02-20').toBe(true);
  });
});

describe('caught: options are not read as splits', () => {
  it('an option premium that falls to a third is not a split question', () => {
    const o1 = { ...buy('o1', 'FAKEO', '2025-01-10', '1', '300'), instrument: 'OPTION' as const };
    const o2 = { ...sell('o2', 'FAKEO', '2025-02-10', '1', '100'), instrument: 'OPTION' as const };
    expect(splitQuestions([], [o1, o2])).toEqual([]);
  });
});

describe('NOT caught (today)', () => {
  it('6 two splits of one stock between the same two month ends: one answer, one ratio, one day', () => {
    // 10 bought, 2-for-1 in Feb, 5 bought in Mar, 3-for-1 in Apr, all 75 sold: the truth is 10*2 + 5 = 25 then x3.
    const t = [
      buy('a', 'FAKE6', '2025-01-10', '10', '750'),
      buy('b', 'FAKE6', '2025-03-05', '5', '375'),
      sell('c', 'FAKE6', '2025-05-02', '75', '1000'),
    ];
    const q = splitQuestions([], t)[0]!;
    // No single (ratio, day) reproduces 2 then 3, yet 7 on a day before the March purchase covers the sale.
    expect(splitAccepts(q, 7, '2025-02-01')).toBe(true);
    // The total gain is right anyway when everything is sold: the lots only differ in how many shares each is.
    expect(ledger(t, [answerId('FAKE6', '2025-05-02', 7, '2025-02-01')]).gain).toBeCloseTo(1000 - 1125, 6);
  });

  it('7 a reverse split, then a sale, with no statement showing the stock: not asked', () => {
    const t = [buy('a', 'FAKE7', '2025-01-10', '100', '100'), sell('b', 'FAKE7', '2025-02-20', '10', '110')];
    expect(splitQuestions([], t)).toEqual([]);
    expect(ledger(t, []).left).toBe(90);
  });

  it('8 a wrong ratio that still covers the sale is accepted when no statement follows', () => {
    const t = [buy('a', 'FAKE8', '2025-01-10', '10', '840'), sell('b', 'FAKE8', '2025-01-25', '34', '950')];
    const q = splitQuestions([], t)[0]!;
    expect(splitAccepts(q, 4, '2025-01-25')).toBe(true); // the right one
    expect(splitAccepts(q, 5, '2025-01-25')).toBe(true); // wrong, but nothing can tell
    expect(splitAccepts(q, 3, '2025-01-25')).toBe(false); // 30 shares cannot cover 34
  });

  it('9 other corporate actions (a spin-off) are not split questions', () => {
    // 10 bought; a spin-off gave 5 shares of a new stock that the notes never bought, then they were sold.
    const t = [buy('a', 'FAKE9', '2025-01-10', '10', '1000'), sell('b', 'FAKE9S', '2025-02-20', '5', '300')];
    expect(splitQuestions([], t)).toEqual([]);
  });

  it('10 a date one day off changes which purchases are multiplied (the note date is not the exchange date)', () => {
    const t = [
      buy('a', 'FAKE10', '2025-01-10', '10', '840'),
      buy('b', 'FAKE10', '2025-03-10', '3', '85'),
      sell('c', 'FAKE10', '2025-05-20', '33', '950'),
    ];
    const q = splitQuestions([], t)[0]!;
    // Split on 2025-03-10 (a purchase that day is already split-adjusted): 10*3 + 3 = 33. One day later: 39.
    expect(splitFit(q, 3, '2025-03-10')?.before).toBe('33');
    expect(splitFit(q, 3, '2025-03-11')?.before).toBe('39');
  });
});
