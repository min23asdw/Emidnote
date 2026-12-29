import { describe, expect, it } from 'vitest';
import { priceSplits, suggestFromPrices } from '@/domain/priceSplits';
import { splitQuestions } from '@/domain/corporateActions';
import { tx } from './domain.helpers';

const week = (n: number) =>
  new Date(Date.parse('2025-01-06T00:00:00Z') + n * 7 * 86_400_000).toISOString().slice(0, 10);
const series = (closes: number[], skip: number[] = []): [string, number][] =>
  closes.map((c, i) => [week(i), c] as [string, number]).filter((_, i) => !skip.includes(i));

describe('splits read off raw weekly closes', () => {
  it('a fall to a third in one week is a 3-for-1; ordinary moves are not', () => {
    expect(priceSplits(series([84, 86, 28.5, 29]))).toEqual([{ week: week(2), ratio: 3 }]);
    expect(priceSplits(series([100, 92, 85, 80, 70]))).toEqual([]);
    expect(priceSplits(series([100, 66]))).toEqual([{ week: week(1), ratio: 1.5 }]);
  });
  it('a gap in the weeks is not read as a fall', () => {
    expect(priceSplits(series([84, 86, 28.5, 29], [1]))).toEqual([]);
  });
});

describe('the suggestion has to fit the notes too', () => {
  const buy = tx({ id: 'a', date: '2025-01-08', type: 'BUY', symbol: 'FAKEP', units: '10', gross: ['840', '840'] });
  const sale = tx({ id: 'b', date: '2025-02-20', type: 'SEL', symbol: 'FAKEP', units: '5', gross: ['145', '145'] });

  it('SCHD-like: 84 bought, 29 sold, the closes fell to a third in week 2', () => {
    const q = splitQuestions([], [buy, sale])[0]!;
    expect(suggestFromPrices(q, series([84, 86, 28.5, 29, 29, 30, 29]))).toEqual({ key: '3', week: week(2) });
  });
  it('closes with no such fall suggest nothing', () => {
    const q = splitQuestions([], [buy, sale])[0]!;
    expect(suggestFromPrices(q, series([84, 80, 70, 60, 50, 45, 30]))).toBeNull();
  });
  it('a fall before the purchase is not this stock splitting for these shares', () => {
    const q = splitQuestions([], [buy, sale])[0]!;
    const early: [string, number][] = [
      ['2024-12-16', 300],
      ['2024-12-23', 98],
      ['2024-12-30', 90],
      ['2025-01-06', 86],
      ['2025-01-13', 85],
    ];
    expect(suggestFromPrices(q, early)).toBeNull();
  });
  it('with two purchase days the split day is offered only when no purchase is in that week', () => {
    const later = tx({ id: 'c', date: '2025-01-30', type: 'BUY', symbol: 'FAKEP', units: '5', gross: ['150', '150'] });
    const oversell = tx({
      id: 'd',
      date: '2025-03-20',
      type: 'SEL',
      symbol: 'FAKEP',
      units: '40',
      gross: ['1160', '1160'],
    });
    const q = splitQuestions([], [buy, later, oversell])[0]!;
    const hint = suggestFromPrices(q, series([84, 86, 85, 84, 84, 28.5, 29, 29, 29]));
    expect(hint?.key).toBe('3');
    expect(hint?.day).toBe(week(5));
  });
});
