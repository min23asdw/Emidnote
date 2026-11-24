// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import '@/i18n';
import type { TxRow } from '@/export/txRows';
import { TX_VIEW_KEY } from '@/features/transactions/txViewState';

const data = vi.hoisted(() => ({ value: undefined as unknown }));
vi.mock('@/features/transactions/useTxData', () => ({ useTxData: () => data.value }));

import { TransactionsPage } from '@/features/transactions/TransactionsPage';

const oneRow = {
  id: 'r1',
  symbol: 'NVDA',
  type: 'BUY',
  tradeDate: '2026-01-05',
  month: '2026-01',
  fileName: 'a.pdf',
  orderId: 'o1',
  taxInvoiceNo: 't1',
  units: '1',
  totalThb: '100',
  feeThb: '0',
  grossThb: '100',
  whtThb: '0',
  rowWarnings: [],
} as unknown as TxRow;

const renderPage = (url = '/transactions') =>
  render(
    <RouterProvider
      router={createMemoryRouter([{ path: '/transactions', element: <TransactionsPage /> }], { initialEntries: [url] })}
    />,
  );

beforeEach(() => {
  sessionStorage.clear();
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

describe('transactions page states', () => {
  it('shows nothing while the ledger loads (it is quick; no skeleton flash)', () => {
    data.value = undefined;
    renderPage();
    expect(screen.queryByTestId('tx-loading')).toBeNull();
    expect(screen.queryByTestId('tx-search')).toBeNull();
  });

  it('an empty ledger offers import and the sample', () => {
    data.value = { rows: [], transactions: [], docs: new Map() };
    renderPage();
    expect(screen.getByTestId('tx-empty-import').getAttribute('href')).toBe('/import');
    expect(screen.getByTestId('tx-empty-sample').getAttribute('href')).toBe('/?sample=1');
  });

  it('no match offers a clear button that empties the remembered search', () => {
    data.value = { rows: [oneRow], transactions: [], docs: new Map() };
    sessionStorage.setItem(TX_VIEW_KEY, JSON.stringify({ search: 'zzzz', filters: [] }));
    renderPage();
    expect((screen.getByTestId('tx-search') as HTMLInputElement).value).toBe('zzzz');
    fireEvent.click(screen.getByTestId('tx-no-match-clear'));
    expect((screen.getByTestId('tx-search') as HTMLInputElement).value).toBe('');
    expect(screen.queryByTestId('tx-no-match')).toBeNull();
  });

  it('the ?q= link wins over the remembered search', () => {
    data.value = { rows: [oneRow], transactions: [], docs: new Map() };
    sessionStorage.setItem(TX_VIEW_KEY, JSON.stringify({ search: 'zzzz', filters: [] }));
    renderPage('/transactions?q=NVDA');
    expect((screen.getByTestId('tx-search') as HTMLInputElement).value).toBe('NVDA');
  });

  it('a ?date= link drops the remembered search too, so it shows every trade of that day', () => {
    data.value = { rows: [oneRow], transactions: [], docs: new Map() };
    sessionStorage.setItem(TX_VIEW_KEY, JSON.stringify({ search: 'zzzz', filters: [] }));
    renderPage('/transactions?date=2024-12-19');
    expect((screen.getByTestId('tx-search') as HTMLInputElement).value).toBe('');
  });
});
