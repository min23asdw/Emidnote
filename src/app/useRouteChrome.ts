import { useEffect, useRef, type RefObject } from 'react';
import { useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';

const TITLE_KEYS: Record<string, string> = {
  '': 'nav.dashboard',
  import: 'nav.import',
  transactions: 'nav.transactions',
  review: 'nav.review',
  tax: 'nav.tax',
  experimental: 'nav.experimental',
  settings: 'nav.settings',
  legal: 'app.legal',
};

/** Translation key of the page name for a path (static names only: never numbers or user data). */
export function pageTitleKey(pathname: string): string {
  return TITLE_KEYS[pathname.split('/')[1] ?? ''] ?? 'app.notFound.title';
}

/**
 * On every route change: the tab title names the page, the window scrolls to the top and focus moves to <main>, so
 * keyboard and screen-reader users start at the new page. Not on the first load, and not when only the hash or the
 * search changes (the pathname is the only trigger).
 */
export function useRouteChrome(mainRef: RefObject<HTMLElement | null>): void {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const previous = useRef<string | null>(null);
  const title = `${t(pageTitleKey(pathname))} · ${t('app.name')}`;
  useEffect(() => {
    document.title = title;
  }, [title]);
  useEffect(() => {
    if (previous.current !== null && previous.current !== pathname) {
      window.scrollTo(0, 0);
      mainRef.current?.focus({ preventScroll: true });
    }
    previous.current = pathname;
  }, [pathname, mainRef]);
}
