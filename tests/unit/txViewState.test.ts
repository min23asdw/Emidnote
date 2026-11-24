// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { TX_VIEW_KEY, loadTxView, saveTxView } from '@/features/transactions/txViewState';

beforeEach(() => sessionStorage.clear());

describe('tx view state (session)', () => {
  it('round-trips search and column filters', () => {
    const filters = [
      { id: 'symbol', value: { kind: 'text' as const, q: 'nv' } },
      { id: 'type', value: { kind: 'enum' as const, values: ['BUY'] } },
    ];
    saveTxView('nvda', filters);
    expect(loadTxView()).toEqual({ search: 'nvda', filters });
  });

  it('nothing saved reads as an empty view', () => {
    expect(loadTxView()).toEqual({ search: '', filters: [] });
  });

  it.each([['not json'], ['null'], ['42'], ['{"search":5,"filters":"x"}']])('ignores bad data %s', (raw) => {
    sessionStorage.setItem(TX_VIEW_KEY, raw);
    expect(loadTxView()).toEqual({ search: '', filters: [] });
  });

  it('drops filters with an unknown column or a malformed value, keeping the good ones', () => {
    sessionStorage.setItem(
      TX_VIEW_KEY,
      JSON.stringify({
        search: 'a',
        filters: [
          { id: 'nope', value: { kind: 'text', q: 'x' } },
          { id: 'symbol', value: { kind: 'enum', values: [1] } },
          { id: 'symbol', value: { kind: 'bogus' } },
          { id: 'symbol', value: { kind: 'text', q: 'ok' } },
        ],
      }),
    );
    expect(loadTxView()).toEqual({ search: 'a', filters: [{ id: 'symbol', value: { kind: 'text', q: 'ok' } }] });
  });

  it('saving an empty view removes the entry', () => {
    saveTxView('a', []);
    saveTxView('', []);
    expect(sessionStorage.getItem(TX_VIEW_KEY)).toBeNull();
  });
});
