// @vitest-environment jsdom
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import '@/i18n';
import { NotFoundPage } from '@/app/NotFoundPage';
import { RouteError } from '@/app/RouteError';
import { OfflinePill } from '@/app/OfflinePill';
import { pageTitleKey, useRouteChrome } from '@/app/useRouteChrome';

beforeEach(() => {
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function Chrome() {
  const ref = useRef<HTMLElement>(null);
  useRouteChrome(ref);
  return (
    <main ref={ref} id="main" tabIndex={-1}>
      page
    </main>
  );
}

describe('404 route', () => {
  it('shows the Thai message and a link home for an unknown path', () => {
    const router = createMemoryRouter([{ path: '*', element: <NotFoundPage /> }], { initialEntries: ['/nope'] });
    render(<RouterProvider router={router} />);
    expect(screen.getByText('ไม่พบหน้านี้')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'กลับหน้าหลัก' }).getAttribute('href')).toBe('/');
  });
});

describe('error element', () => {
  it('replaces a crashed route with a reload button and a backup link', () => {
    // React and the router report the throw themselves; keep the test output quiet.
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const Boom = (): never => {
      throw new Error('x');
    };
    const router = createMemoryRouter([{ path: '/', element: <Boom />, errorElement: <RouteError /> }]);
    render(<RouterProvider router={router} />);
    expect(screen.getByTestId('route-error').getAttribute('role')).toBe('alert');
    expect(screen.getByRole('button', { name: 'โหลดหน้าใหม่' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'ไปที่การสำรองข้อมูล' }).getAttribute('href')).toBe('/settings#backup');
  });
});

describe('route chrome', () => {
  it('maps paths to page names without data', () => {
    expect(pageTitleKey('/')).toBe('nav.dashboard');
    expect(pageTitleKey('/import/gmail')).toBe('nav.import');
    expect(pageTitleKey('/zzz')).toBe('app.notFound.title');
  });

  it('sets the title; focuses main only after a pathname change, not on load or hash change', async () => {
    const router = createMemoryRouter([{ path: '*', element: <Chrome /> }], { initialEntries: ['/'] });
    render(<RouterProvider router={router} />);
    const main = screen.getByRole('main');
    expect(document.title).toBe('ภาพรวม · EmidNote');
    expect(document.activeElement).not.toBe(main);
    await act(() => router.navigate('/#section'));
    expect(document.activeElement).not.toBe(main);
    await act(() => router.navigate('/settings'));
    expect(document.title).toBe('ตั้งค่า · EmidNote');
    expect(document.activeElement).toBe(main);
    expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
  });
});

describe('offline pill', () => {
  it('follows the offline and online events', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    render(<OfflinePill />);
    expect(screen.queryByTestId('offline-pill')).toBeNull();
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.getByRole('status').textContent).toContain('ออฟไลน์อยู่');
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.queryByTestId('offline-pill')).toBeNull();
  });

  it('starts visible when the browser is already offline', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    render(<OfflinePill />);
    expect(screen.getByTestId('offline-pill')).toBeTruthy();
  });
});
