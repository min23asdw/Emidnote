import { describe, expect, it } from 'vitest';
import {
  answerId,
  applyCorporateActions,
  detectCorporateActions,
  ratioKeyOf,
  adjustForCorporateActions,
  manualId,
  pinId,
  priceBreak,
  reverseAccepts,
  splitTradeDays,
  splitAccepts,
  splitDayRange,
  splitGaps,
  splitQuestions,
  type SplitQuestion,
} from '@/domain/corporateActions';
import { runLedger } from '@/domain/lots';
import type { StatementHolding } from '@/domain/types';
import { askedStocks } from '@/features/import/SplitPriceFetch';
import { splitDayWarning } from '@/domain/splitDayCheck';
import { declinedId, trustedSplitIds } from '@/domain/trustedSplits';
import type { StockSplit } from '@/domain/stockSplits';
import { tx } from './domain.helpers';

/**
 * What people really do with the import screen, played end to end: the notes (and sometimes statements), the cards
 * that come up, a user who types what the card allows (the confirm button follows the same rule as `splitAccepts`),
 * and the gain the app then reports against the gain that is true. Fake tickers only.
 */
type Trade = ReturnType<typeof tx>;
type Stmt = { asOf: string; holdings: StatementHolding[] };
const buy = (id: string, symbol: string, date: string, units: string, total: string) =>
  tx({ id, date, type: 'BUY', symbol, units, gross: [total, total] });
const sell = (id: string, symbol: string, date: string, units: string, total: string) =>
  tx({ id, date, type: 'SEL', symbol, units, gross: [total, total] });
const hold = (symbol: string, shares: string): StatementHolding => ({ symbol, shares, avgCostUSD: '1' });

type Decision = 'no' | { ratio: [number, number]; day?: string } | undefined;

/** The user answers every card the way `decide` says, as far as the screen lets them. */
function play(trades: Trade[], statements: Stmt[], decide: (q: SplitQuestion) => Decision, ignored: string[] = []) {
  const ids = [...ignored];
  const blocked: string[] = [];
  for (let i = 0; i < 20; i++) {
    const qs = splitQuestions(statements, trades, new Set(ids)).filter(
      (q) => !blocked.includes(`${q.symbol}|${q.sellDate}`),
    );
    const q = qs[0];
    if (!q) break;
    const d = decide(q);
    if (!d) {
      blocked.push(`${q.symbol}|${q.sellDate}`);
      continue;
    }
    if (d === 'no') {
      ids.push(q.kind === 'REVERSE' ? `REVERSE|${q.symbol}|${q.answerDate}|0` : answerId(q.symbol, q.sellDate, 0));
      continue;
    }
    const [from, to] = d.ratio;
    const range = splitDayRange(q);
    const day = range ? d.day : q.sellDate;
    // The confirm button: refused when the card would refuse.
    if (q.kind === 'SPLIT' && (!day || !splitAccepts(q, to / from, day))) {
      blocked.push(`${q.symbol}|${q.sellDate}`);
      continue;
    }
    ids.push(
      q.kind === 'REVERSE'
        ? `REVERSE|${q.symbol}|${q.answerDate}|${ratioKeyOf({ to: from, from: to })}`
        : answerId(q.symbol, q.sellDate, ratioKeyOf({ from, to }), range ? day : undefined),
    );
  }
  const remaining = splitQuestions(statements, trades, new Set(ids)).filter(
    (q) => !blocked.includes(`${q.symbol}|${q.sellDate}`),
  );
  const adj = applyCorporateActions(trades, detectCorporateActions(statements, trades, new Set(ids)));
  const r = runLedger({ ...adj, method: 'FIFO' });
  const of = (symbol: string) => ({
    gain: r.matches.filter((m) => m.symbol === symbol).reduce((s, m) => s + Number(m.gainCcy), 0),
    left: r.positions.filter((p) => p.symbol === symbol).reduce((s, p) => s + Number(p.units), 0),
    oversold: r.unmatched.filter((u) => u.symbol === symbol).reduce((s, u) => s + Number(u.units), 0),
  });
  return { ids, blocked, remaining, of };
}

describe('journeys that work', () => {
  it('J1 monthly buyer, split in the middle, partial sale, notes only (no statements)', () => {
    // 5 @84 (420) and 5 @86 (430) before a 3-for-1 on 03-10, then 4 @29 (116); 10 sold at 30 on 05-20.
    const t = [
      buy('a', 'FJ1', '2025-01-10', '5', '420'),
      buy('b', 'FJ1', '2025-02-10', '5', '430'),
      buy('c', 'FJ1', '2025-04-02', '4', '116'),
      sell('d', 'FJ1', '2025-05-20', '10', '300'),
    ];
    const r = play(t, [], () => ({ ratio: [1, 3], day: '2025-03-10' }));
    // True: the first lot is 15 shares costing 420; 10 sold cost 280: gain 20.
    expect(r.of('FJ1').gain).toBeCloseTo(20, 6);
    expect(r.of('FJ1').left).toBe(24);
    expect(r.remaining).toEqual([]);
  });

  it('J2 holds through the split to a month end: the statement explains it, no question', () => {
    const t = [buy('a', 'FJ2', '2025-01-10', '10', '840')];
    const st = [
      { asOf: '2025-02-28', holdings: [hold('FJ2', '10')] },
      { asOf: '2025-03-31', holdings: [hold('FJ2', '30')] },
    ];
    expect(splitQuestions(st, t)).toEqual([]);
    expect(play(t, st, () => undefined).of('FJ2').left).toBe(30);
  });

  it('J3 the SCHD report: sold out before month end after a later purchase', () => {
    const t = [
      buy('a', 'FJ3', '2025-01-10', '10', '840'),
      buy('b', 'FJ3', '2025-04-02', '4', '112'),
      sell('c', 'FJ3', '2025-04-20', '5', '145'),
    ];
    const r = play(t, [], () => ({ ratio: [1, 3], day: '2025-03-10' }));
    expect(r.of('FJ3').gain).toBeCloseTo(145 - 5 * 28, 6);
  });

  it('J4 the user says there was no split (a real 65% loss): asked once, never again', () => {
    const t = [buy('a', 'FJ4', '2025-01-10', '10', '840'), sell('b', 'FJ4', '2025-03-20', '5', '145')];
    const r = play(t, [], () => 'no');
    expect(r.of('FJ4').gain).toBeCloseTo(145 - 420, 6);
    expect(r.remaining).toEqual([]);
  });

  it('J5 two funds split in the same month, answered one after the other', () => {
    const t = [
      buy('a', 'FJ5A', '2025-01-10', '2', '1000'),
      buy('b', 'FJ5B', '2025-01-12', '3', '900'),
      sell('c', 'FJ5A', '2025-01-28', '8', '1100'),
      sell('d', 'FJ5B', '2025-01-29', '9', '1000'),
    ];
    const r = play(t, [], (q) => (q.symbol === 'FJ5A' ? { ratio: [1, 4] } : { ratio: [1, 3] }));
    expect(r.of('FJ5A').gain).toBeCloseTo(1100 - 1000, 6);
    expect(r.of('FJ5B').gain).toBeCloseTo(1000 - 900, 6);
  });

  it('J6 a split in 2024 and another in 2025, answered when each sale comes up', () => {
    const t = [
      buy('a', 'FJ6', '2024-01-10', '10', '1000'),
      sell('b', 'FJ6', '2024-06-20', '20', '1100'), // 2-for-1 in May 2024
      buy('c', 'FJ6', '2024-07-01', '5', '250'),
      buy('d', 'FJ6', '2024-08-01', '5', '260'),
      sell('e', 'FJ6', '2025-03-20', '30', '900'), // 3-for-1 in Feb 2025 on the rest (10 held)
    ];
    const r = play(t, [], (q) =>
      q.sellDate < '2025' ? { ratio: [1, 2], day: '2024-05-15' } : { ratio: [1, 3], day: '2025-02-10' },
    );
    expect(r.of('FJ6').oversold).toBe(0);
    expect(r.of('FJ6').left).toBe(0);
  });

  it('J7 bought, sold out, bought again later, then split: the first round trip is not disturbed', () => {
    const t = [
      buy('a', 'FJ7', '2024-01-10', '10', '1000'),
      sell('b', 'FJ7', '2024-02-10', '10', '1200'),
      buy('c', 'FJ7', '2025-01-10', '5', '500'),
      sell('d', 'FJ7', '2025-03-20', '15', '600'),
    ];
    const r = play(t, [], () => ({ ratio: [1, 3], day: '2025-02-01' }));
    expect(r.of('FJ7').gain).toBeCloseTo(200 + (600 - 500), 6);
    expect(r.of('FJ7').left).toBe(0);
  });
});

describe('journeys that go wrong or cannot be done', () => {
  it('G1 the user puts the split after the purchase that was already at the new price: the card says so', () => {
    // 10 @84, split 03-10, 4 @28 on 04-02, all 34 sold on 05-20 @28: picking "between the 28 purchase and the sale" is wrong.
    const t = [
      buy('a', 'FG1', '2025-01-10', '10', '840'),
      buy('b', 'FG1', '2025-04-02', '4', '112'),
      sell('c', 'FG1', '2025-05-20', '34', '952'),
    ];
    const q = splitQuestions([], t)[0]!;
    // The question the card asks: where did the split fall? Two places, each with the trades next to it.
    const gaps = splitGaps(q);
    expect(gaps.map((g) => [g.before.date, g.after.date])).toEqual([
      ['2025-01-10', '2025-04-02'],
      ['2025-04-02', '2025-05-20'],
    ]);
    // The right place lines the prices up: 84 / 3 = 28 against the purchase at 28.
    expect(priceBreak(q, 3, '2025-04-02')).toMatchObject({ adjusted: '28', ok: true });
    // The wrong one does not: 28 / 3 = 9.33 against the sale at 28. Still accepted (nothing hard contradicts it), but flagged.
    expect(priceBreak(q, 3, '2025-05-20')?.ok).toBe(false);
    expect(splitAccepts(q, 3, '2025-05-20')).toBe(true);
    expect(play(t, [], () => ({ ratio: [1, 3], day: '2025-05-20' })).of('FG1').left).toBe(8);
    expect(play(t, [], () => ({ ratio: [1, 3], day: '2025-04-02' })).of('FG1').left).toBe(0);
  });

  it('G1b with one purchase day there is nothing to choose: a single place', () => {
    const t = [buy('a', 'FG1B', '2025-01-10', '10', '840'), sell('b', 'FG1B', '2025-01-25', '30', '870')];
    expect(splitGaps(splitQuestions([], t)[0]!)).toHaveLength(1);
  });

  it('G2 a typo in the ratio (5 for 4) that still covers the sale, no statement: accepted', () => {
    const t = [buy('a', 'FG2', '2025-01-10', '10', '840'), sell('b', 'FG2', '2025-01-25', '34', '950')];
    const r = play(t, [], () => ({ ratio: [1, 5] }));
    expect(r.of('FG2').left).toBe(16); // the true ratio 4 leaves 6; 5 leaves 16, undetected
  });

  it('G3 a typo (5 for 4) is caught when the next statement shows 6 shares', () => {
    const t = [buy('a', 'FG3', '2025-01-10', '10', '840'), sell('b', 'FG3', '2025-01-25', '34', '950')];
    const wrong = play(t, [], () => ({ ratio: [1, 5] }));
    const st = [{ asOf: '2025-01-31', holdings: [hold('FG3', '6')] }];
    const again = splitQuestions(st, t, new Set(wrong.ids));
    expect(again).toHaveLength(1);
    expect(again[0]).toMatchObject({ redoWhy: 'STATEMENT', redoRatio: 4 });
    // Answering what the card now suggests clears it and fixes the shares.
    const fixed = play(
      t,
      st,
      () => ({ ratio: [1, 4] }),
      wrong.ids.filter((id) => !id.startsWith('ANSWER|FG3')),
    );
    expect(fixed.of('FG3').left).toBe(6);
    expect(splitQuestions(st, t, new Set(fixed.ids))).toEqual([]);
  });

  it('G4 an answer of "no" by mistake is asked again when a statement shows the split', () => {
    const t = [buy('a', 'FG4', '2025-01-10', '10', '840'), sell('b', 'FG4', '2025-01-25', '34', '950')];
    const r = play(t, [], () => 'no');
    const st = [{ asOf: '2025-01-31', holdings: [hold('FG4', '6')] }];
    const again = splitQuestions(st, t, new Set(r.ids));
    expect(again).toHaveLength(1);
    expect(again[0]).toMatchObject({ redoWhy: 'STATEMENT', redoRatio: 4 });
  });

  it('G4b a right answer is not asked again when the statement agrees', () => {
    const t = [buy('a', 'FG4B', '2025-01-10', '10', '840'), sell('b', 'FG4B', '2025-01-25', '34', '950')];
    const r = play(t, [], () => ({ ratio: [1, 4] }));
    const st = [{ asOf: '2025-01-31', holdings: [hold('FG4B', '6')] }];
    expect(splitQuestions(st, t, new Set(r.ids))).toEqual([]);
  });

  it('G5 a reverse split sold out in the same month with no statement showing the stock: not asked (gap)', () => {
    const t = [buy('a', 'FG5', '2025-01-10', '12', '1200'), sell('b', 'FG5', '2025-02-10', '8', '1200')];
    expect(splitQuestions([], t)).toEqual([]);
  });

  it('G6 two splits of one stock between two statements, with a purchase between them', () => {
    const t = [
      buy('a', 'FG6', '2025-01-10', '10', '750'),
      buy('b', 'FG6', '2025-03-05', '5', '375'),
      sell('c', 'FG6', '2025-05-02', '75', '1000'),
    ];
    const r = play(t, [], () => ({ ratio: [1, 7], day: '2025-02-01' }));
    // The true split path is 2x on 02-15 and 3x on 04-15; a single ratio of 7 gets the total gain right...
    expect(r.of('FG6').gain).toBeCloseTo(1000 - 1125, 6);
    // ...but the shares per lot are not the true ones; nothing flags it.
    expect(r.remaining).toEqual([]);
  });

  it('G7 split on a day with a purchase the same day at the new price', () => {
    const t = [
      buy('a', 'FG7', '2025-01-10', '10', '840'),
      buy('b', 'FG7', '2025-03-10', '4', '112'), // bought on the split day, already at 28
      sell('c', 'FG7', '2025-05-20', '34', '950'),
    ];
    const r = play(t, [], () => ({ ratio: [1, 3], day: '2025-03-10' }));
    expect(r.of('FG7').left).toBe(0);
  });

  it('G8 a stock bought through reinvested rewards (REW) after the split', () => {
    const rew = tx({ id: 'r', date: '2025-04-02', type: 'REW', symbol: 'FG8', units: '1', gross: ['28', '28'] });
    const t = [buy('a', 'FG8', '2025-01-10', '10', '840'), rew, sell('c', 'FG8', '2025-05-20', '31', '900')];
    const r = play(t, [], () => ({ ratio: [1, 3], day: '2025-03-10' }));
    expect(r.of('FG8').left).toBe(0);
  });

  it('G9 the user answers with the day before the first purchase (a card the range should refuse)', () => {
    const t = [
      buy('a', 'FG9', '2025-01-10', '10', '840'),
      buy('b', 'FG9', '2025-02-10', '5', '420'),
      sell('c', 'FG9', '2025-05-20', '45', '1200'),
    ];
    const r = play(t, [], () => ({ ratio: [1, 3], day: '2025-01-05' }));
    // Typed before the first purchase: the date picker's min stops this on screen; the rule itself?
    expect(r.blocked.length).toBeGreaterThan(0);
  });
});

describe('the trade list the card shows for the split question', () => {
  it('lists each trade day with its price, the first fixed before and the sale fixed after', () => {
    const t = [
      buy('a', 'FT1', '2025-01-10', '10', '840'),
      buy('b', 'FT1', '2025-04-02', '4', '112'),
      buy('c', 'FT1', '2025-04-02', '1', '28'),
      sell('d', 'FT1', '2025-05-20', '34', '952'),
    ];
    const days = splitTradeDays(splitQuestions([], t)[0]!);
    expect(days.map((d) => [d.date, d.trades.length])).toEqual([
      ['2025-01-10', 1],
      ['2025-04-02', 2], // two purchases on one day sit together: a split cannot fall between them
      ['2025-05-20', 1],
    ]);
    expect(days[0]!.trades[0]).toMatchObject({ kind: 'BUY', units: '10', px: '84' });
    expect(days[2]!.trades[0]).toMatchObject({ kind: 'SELL', units: '34' });
  });
});

describe('a stock bought many times at moving prices is not asked about', () => {
  it('a position built over a year at 64-114 and sold at 79 has no price step: no question', () => {
    // The shape of a real report: a stock that never split, bought in small amounts, sold below an old lot (1.44x).
    const prices = [
      '63.62',
      '80.58',
      '78.70',
      '82.01',
      '83.67',
      '99.96',
      '113.70',
      '108.89',
      '92.36',
      '101.55',
      '79.61',
      '85.17',
      '96.80',
    ];
    const t = prices.map((px, i) =>
      buy(`b${i}`, 'FAKEDCA', `2024-${String((i % 9) + 1).padStart(2, '0')}-${String(10 + i)}`, '1', px),
    );
    t.push(sell('s', 'FAKEDCA', '2025-10-27', '0.5', '39.38'));
    expect(splitQuestions([], t)).toHaveLength(0);
  });

  it('a real step still asks: 84 bought, 28 bought after the split, 29 sold from the 84 lot', () => {
    const t = [
      buy('a', 'FAKEDCB', '2025-01-10', '10', '840'),
      buy('b', 'FAKEDCB', '2025-04-02', '4', '112'),
      sell('c', 'FAKEDCB', '2025-04-20', '5', '145'),
    ];
    expect(splitQuestions([], t)).toHaveLength(1);
  });
});

describe('buys a month apart while the price also moves', () => {
  // Same shapes as a real position: the split is mixed with a market move between two notes.
  const cases: [string, ReturnType<typeof buy>[]][] = [
    [
      '2-for-1, market +30% before it',
      [
        buy('1', 'FM1', '2025-01-10', '10', '1000'),
        buy('2', 'FM1', '2025-02-10', '10', '1300'),
        buy('3', 'FM1', '2025-04-10', '10', '700'),
        sell('4', 'FM1', '2025-04-25', '5', '375'),
      ],
    ],
    [
      '2-for-1, market -8% around it',
      [
        buy('1', 'FM2', '2025-01-10', '10', '1000'),
        buy('2', 'FM2', '2025-02-10', '10', '1000'),
        buy('3', 'FM2', '2025-04-10', '10', '460'),
        sell('4', 'FM2', '2025-04-25', '5', '230'),
      ],
    ],
    [
      '2-for-1, market +10% around it',
      [
        buy('1', 'FM3', '2025-01-10', '10', '1000'),
        buy('2', 'FM3', '2025-02-10', '10', '1000'),
        buy('3', 'FM3', '2025-04-10', '10', '550'),
        sell('4', 'FM3', '2025-04-25', '5', '280'),
      ],
    ],
    [
      '4-for-1, market +30% before it',
      [
        buy('1', 'FM4', '2025-01-10', '10', '1000'),
        buy('2', 'FM4', '2025-02-10', '10', '1300'),
        buy('3', 'FM4', '2025-04-10', '10', '300'),
        sell('4', 'FM4', '2025-04-25', '5', '150'),
      ],
    ],
  ];
  it.each(cases)('%s is still asked', (_name, t) => {
    expect(splitQuestions([], t)).toHaveLength(1);
  });

  it('limit: a 2-for-1 plus a 15% drop looks like 2.35x, between 2 and 3, so it is not asked (the next statement catches it)', () => {
    const t = [
      buy('1', 'FM5', '2025-01-10', '10', '1000'),
      buy('2', 'FM5', '2025-02-10', '10', '1100'),
      buy('3', 'FM5', '2025-04-10', '10', '470'),
      sell('4', 'FM5', '2025-04-25', '5', '235'),
    ];
    expect(splitQuestions([], t)).toHaveLength(0);
  });
});

describe('which stocks the split fetch reports on', () => {
  it('only the stocks with an open split question, once each, with the first sale day', () => {
    const t = [
      buy('a', 'FFA', '2025-01-10', '10', '840'),
      buy('b', 'FFA', '2025-04-02', '4', '112'),
      sell('c', 'FFA', '2025-04-20', '5', '145'),
      sell('d', 'FFA', '2025-06-20', '40', '1500'),
      buy('e', 'FFB', '2025-01-10', '10', '100'),
      sell('f', 'FFB', '2025-02-10', '5', '55'), // an ordinary sale: no question
    ];
    expect(askedStocks(splitQuestions([], t))).toEqual([{ symbol: 'FFA', sellDate: '2025-04-20' }]);
  });
});

describe('a sale above the lot it takes cannot be a split', () => {
  it('bought at 52 and 65, a drop to 70 from 105 in between, sold at 72: not asked', () => {
    const t = [
      buy('a', 'FSA', '2025-10-08', '3', '195'),
      buy('b', 'FSA', '2025-12-09', '1', '52'),
      buy('c', 'FSA', '2026-05-10', '1', '105'),
      buy('d', 'FSA', '2026-08-01', '1', '70'),
      sell('e', 'FSA', '2026-08-20', '1', '72'),
    ];
    expect(splitQuestions([], t)).toHaveLength(0);
  });
});

describe('a split typed in by hand, for a stock the app never asked about', () => {
  it('the answer alone (stock, day, ratio) multiplies only the trades before that day, and removing it undoes it', () => {
    const t = [
      buy('a', 'FMAN', '2025-01-10', '10', '840'),
      buy('b', 'FMAN', '2025-04-02', '4', '112'),
      sell('c', 'FMAN', '2025-04-20', '5', '145'),
    ];
    const id = answerId('FMAN', '2025-03-10', 3, '2025-03-10');
    const on = adjustForCorporateActions([], t, new Set([id]));
    expect(on.actions.map((a) => [a.symbol, a.date, a.split])).toEqual([['FMAN', '2025-03-10', { from: 1, to: 3 }]]);
    expect(adjustForCorporateActions([], t, new Set()).actions).toHaveLength(0);
  });
});

describe('a reverse split that really happened answers the statement question', () => {
  // 100 held, a 10-for-1 reverse split in February, 3 sold afterwards at the new price: the statement shows 7 left.
  const t = [buy('a', 'FRV', '2025-01-10', '100', '1000'), sell('b', 'FRV', '2025-02-25', '3', '330')];
  const q = { symbol: 'FRV', answerDate: '2025-02-28', statementShares: '7' };
  it('accepts the true ratio on a day before the sale, and no other', () => {
    expect(reverseAccepts(t, q, { from: 10, to: 1 }, '2025-02-20')).toBe(true);
    expect(reverseAccepts(t, q, { from: 5, to: 1 }, '2025-02-20')).toBe(false);
    expect(reverseAccepts(t, q, { from: 10, to: 1 }, '2025-03-05')).toBe(false); // after the statement day
  });
});

describe('trusting what Massive reports', () => {
  const sp = (
    symbol: string,
    date: string,
    from: number,
    to: number,
    source: 'massive' | 'manual' = 'massive',
  ): StockSplit => ({
    id: `${symbol}|${date}`,
    symbol,
    date,
    from,
    to,
    source,
  });
  const t = [buy('a', 'FTM', '2025-01-10', '10', '840'), sell('c', 'FTM', '2025-04-20', '5', '145')];

  it('counts a stock received by reward or exchange before the day as held', () => {
    const got = [{ ...buy('r', 'FTM', '2025-01-10', '10', '840'), type: 'REW' as const }];
    expect(trustedSplitIds([sp('FTM', '2025-03-10', 1, 3)], got, [])).toEqual([
      answerId('FTM', '2025-03-10', 3, '2025-03-10'),
    ]);
  });

  it('writes the answer for a split of a stock bought before the day, and the ledger uses it', () => {
    const ids = trustedSplitIds([sp('FTM', '2025-03-10', 1, 3)], t, []);
    expect(ids).toEqual([answerId('FTM', '2025-03-10', 3, '2025-03-10')]);
    const on = adjustForCorporateActions([], t, new Set(ids));
    expect(on.actions.map((a) => [a.symbol, a.date, a.split])).toEqual([['FTM', '2025-03-10', { from: 1, to: 3 }]]);
  });

  it("skips: a stock first bought after the split, a reverse split, the user's own entry, a split taken back, one already saved", () => {
    expect(trustedSplitIds([sp('FTM', '2024-12-01', 1, 3)], t, [])).toEqual([]); // bought after it
    // A reverse split is not answered, only its day is pinned for the statement's own finding.
    expect(trustedSplitIds([sp('FTM', '2025-03-10', 10, 1)], t, [])).toEqual([
      pinId('FTM', { from: 10, to: 1 }, '2025-03-10'),
    ]);
    expect(trustedSplitIds([sp('FTM', '2025-03-10', 1, 3, 'manual')], t, [])).toEqual([]);
    expect(trustedSplitIds([sp('FTM', '2025-03-10', 1, 3)], t, [declinedId('FTM', '2025-03-10')])).toEqual([]);
    const saved = answerId('FTM', '2025-03-10', 3, '2025-03-10');
    expect(trustedSplitIds([sp('FTM', '2025-03-10', 1, 3)], t, [saved])).toEqual([]);
  });

  it("the user's own yes-answer that already covers the day wins, so the split is not counted twice", () => {
    const mine = answerId('FTM', '2025-04-20', 3, '2025-03-15');
    expect(trustedSplitIds([sp('FTM', '2025-03-10', 1, 3)], t, [mine])).toEqual([]);
  });
});

describe('editing a split Massive reported', () => {
  it('the corrected answer replaces it and the original is not applied again', () => {
    const t = [buy('a', 'FTE', '2025-01-10', '10', '840'), sell('c', 'FTE', '2025-04-20', '5', '145')];
    const massive: StockSplit = { id: 'x', symbol: 'FTE', date: '2025-03-10', from: 1, to: 3, source: 'massive' };
    // The user changes it to 1 → 4 on 03-12: their answer, the original taken back.
    const ignored = [answerId('FTE', '2025-03-12', 4, '2025-03-12'), declinedId('FTE', '2025-03-10')];
    expect(trustedSplitIds([massive], t, ignored)).toEqual([]);
    const on = adjustForCorporateActions([], t, new Set(ignored));
    expect(on.actions.map((a) => [a.date, a.split])).toEqual([['2025-03-12', { from: 1, to: 4 }]]);
  });
});

describe('a reverse split typed in by hand, and one Massive dated', () => {
  const t = [buy('a', 'FMR', '2025-01-10', '100', '1000'), sell('b', 'FMR', '2025-02-25', '3', '330')];
  it('MANUAL 10 → 1 on a day needs no statement: only trades before it are divided', () => {
    const id = manualId('FMR', { from: 10, to: 1 }, '2025-02-20');
    const on = adjustForCorporateActions([], t, new Set([id]));
    expect(on.actions.map((a) => [a.symbol, a.date, a.split])).toEqual([['FMR', '2025-02-20', { from: 10, to: 1 }]]);
    expect(manualId('FMR', { from: 2, to: 2 }, '2025-02-20')).toBeTruthy(); // an equal ratio is simply not applied
    expect(
      adjustForCorporateActions([], t, new Set([manualId('FMR', { from: 2, to: 2 }, '2025-02-20')])).actions,
    ).toEqual([]);
  });

  it("a pinned day dates the statement's own finding", () => {
    // 100 shares at the end of January, 10 at the end of February, nothing traded: a 10-for-1 reverse split.
    const only = [buy('a', 'FMR', '2025-01-10', '100', '1000')];
    const st = [
      { asOf: '2025-01-31', holdings: [hold('FMR', '100')] },
      { asOf: '2025-02-28', holdings: [hold('FMR', '10')] },
    ];
    const plain = adjustForCorporateActions(st, only, new Set());
    expect(plain.actions.find((a) => a.symbol === 'FMR')).toMatchObject({ date: '2025-02-28', uncertain: false });
    const pinned = adjustForCorporateActions(st, only, new Set([pinId('FMR', { from: 10, to: 1 }, '2025-02-20')]));
    expect(pinned.actions.find((a) => a.symbol === 'FMR')?.date).toBe('2025-02-20');
  });
});

describe('a note dated a day off from the market', () => {
  const split = { from: 1, to: 3 };
  const base = [buy('a', 'FDO', '2025-01-10', '10', '840')];
  it('warns when every trade on the split day is still at the old price, and says the next day', () => {
    // 84 before; a buy dated on the split day at 83 is an old-price trade (the new price would be about 28).
    const t = [...base, buy('b', 'FDO', '2025-03-10', '1', '83'), buy('c', 'FDO', '2025-03-12', '1', '28')];
    expect(splitDayWarning(t, 'FDO', split, '2025-03-10')).toEqual({ count: 1, before: '84', nextDay: '2025-03-11' });
  });
  it('is quiet when the split-day trade is at the new price, or there is nothing to compare', () => {
    const fresh = [...base, buy('b', 'FDO', '2025-03-10', '1', '28')];
    expect(splitDayWarning(fresh, 'FDO', split, '2025-03-10')).toBeNull();
    expect(splitDayWarning(base, 'FDO', split, '2025-03-10')).toBeNull(); // no trade on the day
    expect(splitDayWarning([buy('b', 'FDO', '2025-03-10', '1', '83')], 'FDO', split, '2025-03-10')).toBeNull(); // no earlier price
  });
  it('is quiet when one of the split-day trades is at the new price (the day is right)', () => {
    const mixed = [...base, buy('b', 'FDO', '2025-03-10', '1', '83'), buy('c', 'FDO', '2025-03-10', '1', '28')];
    expect(splitDayWarning(mixed, 'FDO', split, '2025-03-10')).toBeNull();
  });
  it('works the other way for a reverse split (the price rises)', () => {
    const rev = [buy('a', 'FDR', '2025-01-10', '100', '100'), buy('b', 'FDR', '2025-03-10', '1', '1.02')];
    expect(splitDayWarning(rev, 'FDR', { from: 10, to: 1 }, '2025-03-10')?.count).toBe(1);
  });
});

describe('a stock only a statement shows', () => {
  it('a reverse split of it is pinned from Massive, a forward one is not (nothing to multiply)', () => {
    const only = new Map([['FSO', '2025-01-31']]);
    const rev: StockSplit = { id: 'r', symbol: 'FSO', date: '2025-03-10', from: 10, to: 1, source: 'massive' };
    const fwd: StockSplit = { id: 'f', symbol: 'FSO', date: '2025-03-10', from: 1, to: 3, source: 'massive' };
    expect(trustedSplitIds([rev], [], [], only)).toEqual([pinId('FSO', { from: 10, to: 1 }, '2025-03-10')]);
    expect(trustedSplitIds([fwd], [], [], only)).toEqual([]);
    expect(trustedSplitIds([rev], [], [], new Map())).toEqual([]); // no statement, no note: nothing known about it
    expect(trustedSplitIds([{ ...rev, date: '2025-01-15' }], [], [], only)).toEqual([]); // before the first statement
  });
});
