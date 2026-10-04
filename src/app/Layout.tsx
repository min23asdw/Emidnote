import { useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router';
import { useTranslation } from 'react-i18next';
import {
  FileUp,
  Landmark,
  LayoutDashboard,
  ListChecks,
  Lock,
  Moon,
  Settings,
  Sun,
  Table2,
  Monitor,
} from 'lucide-react';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { usePrefs, type Theme } from './prefs';
import { initPwa } from './pwa';
import { useDecideCount } from '@/features/review/useDecideCount';
import { useHasDocuments } from './useHasDocuments';

const NAV = [
  { to: '/', key: 'dashboard', icon: LayoutDashboard },
  { to: '/import', key: 'import', icon: FileUp },
  { to: '/transactions', key: 'transactions', icon: Table2 },
  { to: '/review', key: 'review', icon: ListChecks },
  { to: '/tax', key: 'tax', icon: Landmark },
  { to: '/settings', key: 'settings', icon: Settings },
] as const;

const NEXT_THEME: Record<Theme, Theme> = { system: 'light', light: 'dark', dark: 'system' };
const THEME_ICON = { system: Monitor, light: Sun, dark: Moon };

export function Layout() {
  const { t } = useTranslation();
  const { theme, setTheme, locale, setLocale } = usePrefs();
  const [update, setUpdate] = useState<(() => void) | null>(null);
  useEffect(() => initPwa((fn) => setUpdate(() => fn)), []);
  const ThemeIcon = THEME_ICON[theme];
  const toDecide = useDecideCount();
  const hasDocuments = useHasDocuments();

  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:m-2 focus:rounded focus:bg-card focus:p-2"
      >
        {t('app.skip')}
      </a>
      <header className="sticky top-0 z-30 border-b bg-background/85 backdrop-blur">
        <div className="mx-auto flex max-w-[1440px] items-center gap-3 px-4 py-2">
          <NavLink to="/" className="flex items-center gap-2 font-semibold">
            <img src="/icons/favicon-32.png" alt="" width={24} height={24} className="rounded-md" />
            {t('app.name')}
          </NavLink>
          <span className="hidden items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary sm:inline-flex">
            <Lock className="size-3" aria-hidden /> {t('app.localOnly')}
          </span>
          <div className="ml-auto flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              aria-label={`${t('theme.label')}: ${t(`theme.${theme}`)}`}
              onClick={() => setTheme(NEXT_THEME[theme])}
            >
              <ThemeIcon className="size-4" aria-hidden />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t('lang.label')}
              onClick={() => setLocale(locale === 'th' ? 'en' : 'th')}
            >
              {locale === 'th' ? 'EN' : 'ไทย'}
            </Button>
          </div>
        </div>
        <nav aria-label="main" className="mx-auto flex max-w-[1440px] gap-1 overflow-x-auto px-2 pb-2">
          {NAV.map(({ to, key, icon: Icon }) =>
            key === 'tax' && hasDocuments === false ? (
              // Tax needs imported trades; until then the item is shown but can't be used (it says why).
              <span
                key={to}
                role="link"
                aria-disabled="true"
                title={t('nav.taxDisabled')}
                className="relative flex min-h-11 cursor-not-allowed items-center gap-2 rounded-xl px-3 text-sm whitespace-nowrap text-muted-foreground/60"
                data-testid="nav-tax-disabled"
              >
                <Icon className="size-4" aria-hidden /> {t(`nav.${key}`)}
                <span className="sr-only">({t('nav.taxDisabled')})</span>
              </span>
            ) : (
              <NavLink
                key={to}
                to={to}
                end={to === '/'}
                className={({ isActive }) =>
                  cn(
                    'flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm whitespace-nowrap transition',
                    isActive ? 'bg-primary/12 font-medium text-primary' : 'text-muted-foreground hover:bg-muted',
                  )
                }
              >
                <Icon className="size-4" aria-hidden /> {t(`nav.${key}`)}
                {key === 'review' && toDecide > 0 && (
                  <span
                    className="num rounded-full bg-danger px-1.5 text-xs font-semibold text-danger-foreground"
                    data-testid="nav-review-badge"
                    aria-label={t('review.banner', { count: toDecide })}
                  >
                    {toDecide}
                  </span>
                )}
              </NavLink>
            ),
          )}
        </nav>
      </header>
      {update && (
        <div role="status" className="bg-info/15 px-4 py-2 text-center text-sm">
          New version available ·{' '}
          <button className="underline" onClick={update}>
            reload
          </button>
        </div>
      )}
      <main id="main" className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6">
        <Outlet />
      </main>
      <footer className="border-t px-4 py-4 text-center text-xs text-muted-foreground">{t('app.disclaimer')}</footer>
    </div>
  );
}
