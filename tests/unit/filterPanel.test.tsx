// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@/i18n';
import { FilterPanel } from '@/features/transactions/FilterPanel';
import { withQuick } from '@/features/transactions/QuickFilter';
import type { TxRow } from '@/export/txRows';

afterEach(cleanup);

const row = (market: 'OFFSHORE' | 'TH', instrument: 'STOCK' | 'FUND', totalThb: string, type = 'BUY'): TxRow =>
  ({ market, instrument, totalThb, type, currency: market === 'TH' ? 'THB' : 'USD', check: 'OK' }) as TxRow;
const ROWS = [
  row('OFFSHORE', 'STOCK', '1000'),
  row('OFFSHORE', 'STOCK', '90000'),
  row('OFFSHORE', 'STOCK', '5000', 'SEL'),
  row('TH', 'FUND', '200'),
  row('TH', 'FUND', '800'),
];
const panel = (filters: Parameters<typeof withQuick>[0]) => (
  <FilterPanel base={ROWS} filters={filters} setFilters={vi.fn()} shown={0} total={ROWS.length} />
);
const bounds = () => {
  const f = screen.getByTestId('filter-totalThb');
  const get = (re: RegExp) => (within(f).getAllByRole('textbox', { name: re })[0] as HTMLInputElement).value;
  return [get(/ต่ำสุด/), get(/สูงสุด/)];
};

describe('filter panel follows the other filters', () => {
  it('shows the range of every row with no filter, and of the chosen kind when a chip is on', () => {
    const { rerender } = render(panel([]));
    expect(bounds()).toEqual(['200', '90,000']);
    rerender(panel(withQuick([], 'fund')));
    expect(bounds()).toEqual(['200', '800']);
    rerender(panel(withQuick([], 'offshore')));
    expect(bounds()).toEqual(['1,000', '90,000']);
  });

  it('offers only the choices that exist in that kind', () => {
    const { rerender } = render(panel([]));
    const t = () => within(screen.getByTestId('filter-type')).getAllByRole('button').map((b) => b.textContent);
    expect(t()).toEqual(['BUY', 'SEL']);
    rerender(panel(withQuick([], 'fund')));
    expect(t()).toEqual(['BUY']);
  });

  it('does not shrink a column by its own filter', () => {
    render(panel([{ id: 'totalThb', value: { kind: 'num', min: '900' } }]));
    expect(bounds()).toEqual(['900', '90,000']);
    expect(within(screen.getByTestId('filter-totalThb')).getAllByRole('slider')).toHaveLength(2);
  });

  it('typing a bound sets the filter and a bound at the data end is shown as is', () => {
    const set = vi.fn();
    render(<FilterPanel base={ROWS} filters={[]} setFilters={set} shown={5} total={5} />);
    const f = screen.getByTestId('filter-totalThb');
    fireEvent.change(within(f).getAllByRole('textbox', { name: /สูงสุด/ })[0]!, { target: { value: '3000' } });
    expect(set).toHaveBeenCalledWith([{ id: 'totalThb', value: { kind: 'num', max: '3000' } }]);
  });
});

describe('matchesFilter on ranges', () => {
  it('stays exact at the bounds and for tiny differences', async () => {
    const { matchesFilter } = await import('@/features/transactions/filters');
    const range = (min?: string, max?: string) => ({ kind: 'num' as const, ...(min ? { min } : {}), ...(max ? { max } : {}) });
    expect(matchesFilter('0.1370540', range('0.137054', '0.137054'))).toBe(true);
    expect(matchesFilter('0.1370541', range(undefined, '0.137054'))).toBe(false);
    expect(matchesFilter('0.1370539', range('0.137054'))).toBe(false);
    expect(matchesFilter('1000', range('1000', '1000'))).toBe(true);
    expect(matchesFilter('999.99', range('1000'))).toBe(false);
    expect(matchesFilter('123456789.12', range('123456789.13'))).toBe(false);
    expect(matchesFilter('123456789.13', range('123456789.13'))).toBe(true);
    expect(matchesFilter('-5', range('-5.5', '-4.5'))).toBe(true);
    expect(matchesFilter(null, range('0'))).toBe(false);
  });
});
