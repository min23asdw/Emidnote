import { describe, expect, it } from 'vitest';
import { liveBalance, type BalanceModel } from '@/features/dashboard/wealthModel';
import type { InvestedPoint } from '@/domain/metrics';

const sheet: BalanceModel = {
  dates: ['2026-09-30', '2026-10-31'],
  holdings: [9000, 10000],
  cash: [500, 400],
  capital: [8000, 8500],
  live: null,
};
const point = (date: string, ccy: string): InvestedPoint =>
  ({ date, investedCcy: ccy, investedTHB: String(Number(ccy) * 34) }) as InvestedPoint;
const base = {
  balance: sheet,
  held: [{ value: 7000 }, { value: 4500 }],
  marketAsOf: '2026-11-14',
  flows: [],
  series: [point('2026-10-20', '8500'), point('2026-11-05', '8800')],
  currency: 'USD' as const,
};

describe('liveBalance', () => {
  it('ends the sheet at the market close: holdings at that price, capital as of that day', () => {
    expect(liveBalance(base)).toEqual({ date: '2026-11-14', holdings: 11500, cash: 400, capital: 8800 });
  });

  it('moves the last cash by what happened after the statement, up to the close only', () => {
    const flows = [
      { date: '2026-10-31', value: -999 }, // on the statement day: already in its cash
      { date: '2026-11-03', value: 300 },
      { date: '2026-11-05', value: -200 },
      { date: '2026-11-20', value: -50 }, // after the close
    ];
    expect(liveBalance({ ...base, flows })?.cash).toBe(500);
  });

  it('never shows negative cash (a deposit not imported yet)', () => {
    expect(liveBalance({ ...base, flows: [{ date: '2026-11-03', value: -1000 }] })?.cash).toBe(0);
  });

  it('adds nothing without a market close newer than the last statement, or without statements', () => {
    expect(liveBalance({ ...base, marketAsOf: null })).toBeNull();
    expect(liveBalance({ ...base, marketAsOf: '2026-10-31' })).toBeNull();
    expect(liveBalance({ ...base, balance: { ...sheet, dates: [], holdings: [], cash: [], capital: [] } })).toBeNull();
  });
});
