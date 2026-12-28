// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@/i18n';
import { activeQuick, QuickFilter, withQuick } from '@/features/transactions/QuickFilter';
import type { TxRow } from '@/export/txRows';

const row = (market: 'OFFSHORE' | 'TH', instrument: 'STOCK' | 'FUND' | 'OPTION'): TxRow => ({ market, instrument }) as TxRow;
const enumF = (id: string, v: string) => ({ id, value: { kind: 'enum' as const, values: [v] } });

afterEach(cleanup);

describe('quick filter presets', () => {
  it('sets market and instrument together and keeps other filters', () => {
    const other = { id: 'symbol', value: { kind: 'text' as const, q: 'AAPL' } };
    const next = withQuick([other, enumF('market', 'OFFSHORE')], 'fund');
    expect(next).toEqual([other, enumF('market', 'TH'), enumF('instrument', 'FUND')]);
    expect(activeQuick(next)).toBe('fund');
    expect(withQuick(next, null)).toEqual([other]);
  });
  it('tells groups apart and ignores a panel filter that is not one of them', () => {
    expect(activeQuick(withQuick([], 'offshore'))).toBe('offshore');
    expect(activeQuick(withQuick([], 'thaiStock'))).toBe('thaiStock');
    expect(activeQuick([])).toBeNull();
    expect(activeQuick([enumF('market', 'TH')])).toBeNull();
  });
});

describe('<QuickFilter>', () => {
  it('is hidden when the ledger holds one kind only', () => {
    render(<QuickFilter rows={[row('OFFSHORE', 'STOCK')]} filters={[]} setFilters={() => {}} />);
    expect(screen.queryByTestId('quick-filter')).toBeNull();
  });
  it('offers only the kinds that exist, with counts, and applies the pick', () => {
    const set = vi.fn();
    render(
      <QuickFilter
        rows={[row('OFFSHORE', 'STOCK'), row('OFFSHORE', 'OPTION'), row('TH', 'FUND')]}
        filters={[]}
        setFilters={set}
      />,
    );
    expect(screen.getByTestId('quick-offshore').textContent).toContain('2');
    expect(screen.getByTestId('quick-fund').textContent).toContain('1');
    expect(screen.queryByTestId('quick-thaiStock')).toBeNull();
    expect(screen.getByTestId('quick-all').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByTestId('quick-fund'));
    expect(set).toHaveBeenCalledWith([enumF('market', 'TH'), enumF('instrument', 'FUND')]);
  });
});
