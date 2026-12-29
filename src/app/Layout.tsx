import { Fragment, lazy, Suspense, useEffect, useRef, useState, type CSSProperties } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import {
  Compass,
  FileUp,
  Globe,
  Landmark,
  LayoutDashboard,
  ListChecks,
  Eye,
  EyeOff,
  Lock,
  LockKeyhole,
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
import { UpdatePrompt } from './UpdatePrompt';
import { RereadDialog } from './RereadDialog';
import { useLiveQuery } from 'dexie-react-hooks';
import { autoApplySplits } from '@/features/transactions/trustedSplits';
import { OfflinePill } from './OfflinePill';
import { useRouteChrome } from './useRouteChrome';
import { useDecideCount } from '@/features/review/useDecideCount';
import { useImportState } from './useHasDocuments';
import { useImportBusy } from '@/features/import/importBusy';
import { NEEDS_DOCUMENTS, pageReady } from './NeedsDocuments';
import { lockNow, useVault } from './vaultState';
import { DemoStrip } from './DemoStrip';
import { SampleWatermark } from '@/components/SampleWatermark';
import { GithubMark } from './GithubMark';
import { SupportBubble } from './SupportBubble';
import { PerfJobPill } from '@/features/experimental/PerfJobPill';
import { getRealDb, setDemoActive } from '@/db/dexie';
import { prefetchRoute, prefetchWhenIdle } from './routeLoaders';
import { startTour, startTourOnFirstVisit, useTour } from '@/features/tour/tourStore';

// Loaded on first use: most visits never open the tour.
const TourOverlay = lazy(() => import('@/features/tour/TourOverlay'));

const NAV = [
  { to: '/', key: 'dashboard', icon: LayoutDashboard },
  { to: '/import', key: 'import', icon: FileUp },
  { to: '/transactions', key: 'transactions', icon: Table2 },
  { to: '/review', key: 'review', icon: ListChecks },
  { to: '/tax', key: 'tax', icon: Landmark },
  // The one page that may use the network (weekly prices, opt-in): see DECISIONS "Experimental network use".
  { to: '/experimental', key: 'experimental', icon: Globe },
  { to: '/settings', key: 'settings', icon: Settings },
] as const;
/** First path segment of each tab, in tab-bar order ('' is the Dashboard at '/'). */
const NAV_ORDER: readonly string[] = NAV.map((n) => n.to.split('/')[1] ?? '');

/** The project's source (user feedback: a GitHub link beside the language switch). */
const SOURCE_URL = 'https://github.com/min23asdw/Emidnote';

const NEXT_THEME: Record<Theme, Theme> = { system: 'light', light: 'dark', dark: 'system' };
const THEME_ICON = { system: Monitor, light: Sun, dark: Moon };

export function Layout() {
  const { t } = useTranslation();
  const { theme, setTheme, locale, setLocale, mask, setMask } = usePrefs();
  const vaultOn = useVault((v) => v.enabled);
  const [update, setUpdate] = useState<(() => Promise<void>) | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  useRouteChrome(mainRef);
  const updateShowing = update !== null && !updateDismissed;
  useEffect(() => initPwa((fn) => setUpdate(() => fn)), []);
  // Fetch the main pages' code ahead of time, so the first tap on a tab doesn't wait for the network (phones have no
  // hover, so this matters most there).
  useEffect(() => prefetchWhenIdle(), []);
  // After an update: splits Massive reports are fetched and applied once, without opening any page.
  // Waits for the first note when the app was opened empty (notes imported later in the visit).
  const hasNotes = useLiveQuery(async () => (await getRealDb().transactions.count()) > 0, []);
  useEffect(() => {
    if (hasNotes) void autoApplySplits(getRealDb());
  }, [hasNotes]);
  const ThemeIcon = THEME_ICON[theme];
  const toDecide = useDecideCount();
  const imports = useImportState();
  const importing = useImportBusy((s) => s.busy);
  const touring = useTour((s) => s.active);
  // Tour (user feedback): a page that needs documents opens before any import, on the demo database. Decided here,
  // before the page renders, so every getDb() in it reads the demo data; the key below remounts the page on a switch.
  const routeKey = useLocation().pathname.split('/')[1] ?? '';
  // Which way the page slides in: along the tab bar, from where you were to the tab you pressed. No motion on the
  // very first paint (it would only delay what the visitor came to see), and a page outside the bar just fades up.
  // Derived while rendering (the "previous value" pattern) so the new page's first frame already has its direction.
  const [move, setMove] = useState<{ key: string; dir: -1 | 0 | 1; moved: boolean }>({
    key: routeKey,
    dir: 0,
    moved: false,
  });
  if (move.key !== routeKey) {
    const from = NAV_ORDER.indexOf(move.key);
    const to = NAV_ORDER.indexOf(routeKey);
    setMove({ key: routeKey, dir: from < 0 || to < 0 ? 0 : to > from ? 1 : -1, moved: true });
  }
  const navRef = useRef<HTMLElement>(null);
  // On a phone the tab bar scrolls sideways: keep the current tab in view.
  useEffect(() => {
    const el = navRef.current?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!el || !navRef.current) return;
    const bar = navRef.current;
    const left = el.offsetLeft - (bar.clientWidth - el.offsetWidth) / 2;
    bar.scrollTo({ left: Math.max(0, left) });
  }, [routeKey]);
  const onDemo = (key: string) => NEEDS_DOCUMENTS.has(key) && pageReady(key, imports) === false;
  const demo = !importing && onDemo(routeKey);
  setDemoActive(demo);
  // Once the import count is known: a first-time visitor gets the tour straight away.
  const known = imports !== undefined;
  const hasDocuments = !!imports?.documents;
  useEffect(() => {
    if (known && !importing) startTourOnFirstVisit(hasDocuments, routeKey);
    // Only on arrival: later page changes never start it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [known]);

  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-card focus:p-2 focus:ring-2 focus:ring-ring focus:outline-none"
      >
        {t('app.skip')}
      </a>
      <header className="sticky top-0 z-30 border-b bg-background/85 backdrop-blur">
        <div className="mx-auto flex max-w-[1440px] items-center gap-3 px-4 py-2 max-sm:gap-2">
          {importing ? (
            <span
              className="flex cursor-not-allowed items-center gap-2 font-semibold opacity-60"
              aria-disabled="true"
              title={t('nav.importing')}
            >
              <img src="/icons/logo.svg" alt="" width={24} height={24} />
              {t('app.name')}
            </span>
          ) : (
            <NavLink to="/" className="flex items-center gap-2 font-semibold">
              <img src="/icons/logo.svg" alt="" width={24} height={24} />
              {t('app.name')}
            </NavLink>
          )}
          <span className="hidden items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary sm:inline-flex">
            <Lock className="size-3" aria-hidden /> {t('app.localOnly')}
          </span>
          {/* Phones (user feedback): the buttons sit tighter and flush right, leaving the app name its room. */}
          <div className="ml-auto flex items-center gap-1 max-sm:-mr-2 max-sm:gap-0 max-sm:[&>*]:min-w-9 max-sm:[&>*]:px-2! pointer-coarse:max-sm:[&>*]:min-w-10">
            {!importing && (
              <Button
                variant="ghost"
                size="sm"
                onClick={startTour}
                aria-label={t('tour.start')}
                title={t('tour.start')}
                data-testid="tour-start"
              >
                <Compass className="size-4" aria-hidden />
                <span className="hidden md:inline">{t('tour.start')}</span>
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              aria-label={t('mask.label')}
              aria-pressed={mask}
              title={t('mask.label')}
              onClick={() => setMask(!mask)}
              data-testid="mask-toggle"
            >
              {mask ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
            </Button>
            {vaultOn && (
              <Button
                variant="ghost"
                size="sm"
                aria-label={t('vault.lockLabel')}
                title={t('vault.lockLabel')}
                // Locking reloads the tab; not while an import is writing.
                disabled={importing}
                onClick={lockNow}
                data-testid="vault-lock"
              >
                <LockKeyhole className="size-4" aria-hidden />
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              aria-label={t(`theme.next.${NEXT_THEME[theme]}`)}
              title={t(`theme.next.${NEXT_THEME[theme]}`)}
              onClick={() => setTheme(NEXT_THEME[theme])}
            >
              <ThemeIcon className="size-4" aria-hidden />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              // Shows both languages with the current one highlighted (user feedback: showing only the other language read
              // as the wrong one). The accessible name starts with the visible text (WCAG 2.5.3). Phones: only the current
              // one, to leave the app name room in the header (user feedback).
              aria-label={`TH / EN · ${t('lang.label')}`}
              title={t('lang.label')}
              onClick={() => setLocale(locale === 'th' ? 'en' : 'th')}
              data-testid="lang-toggle"
            >
              <span className={locale === 'th' ? 'font-semibold text-primary' : 'text-muted-foreground max-sm:hidden'}>
                TH
              </span>
              <span className="text-muted-foreground max-sm:hidden" aria-hidden>
                /
              </span>
              <span className={locale === 'en' ? 'font-semibold text-primary' : 'text-muted-foreground max-sm:hidden'}>
                EN
              </span>
            </Button>
            <a
              href={SOURCE_URL}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t('app.source')}
              title={t('app.source')}
              className="inline-flex h-9 min-w-11 pointer-coarse:h-11 items-center justify-center rounded-xl px-3 transition hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              data-testid="source-link"
            >
              <GithubMark className="size-4" />
            </a>
          </div>
        </div>
        <nav
          ref={navRef}
          aria-label={t('nav.main')}
          className="nav-scroll relative mx-auto flex max-w-[1440px] gap-1 overflow-x-auto px-2 pb-2"
        >
          {NAV.map(({ to, key, icon: Icon }) =>
            importing ? (
              // Locked while an import runs (leaving would stop it).
              <span
                key={to}
                role="link"
                aria-disabled="true"
                aria-current={key === 'import' ? 'page' : undefined}
                title={t('nav.importing')}
                className={cn(
                  'relative flex min-h-11 cursor-not-allowed items-center gap-2 rounded-xl px-3 text-sm whitespace-nowrap',
                  key === 'import' ? 'bg-primary/12 font-medium text-primary' : 'text-muted-foreground/60',
                )}
                data-testid={`nav-${key}-disabled`}
              >
                <Icon className="size-4" aria-hidden /> {t(`nav.${key}`)}
                <span className="sr-only">({t('nav.importing')})</span>
              </span>
            ) : (
              <NavLink
                key={to}
                to={to}
                end={to === '/'}
                // Desktop: hover or keyboard focus. Phone: touchstart comes ~100-300 ms before the click.
                onPointerEnter={() => prefetchRoute(to)}
                onFocus={() => prefetchRoute(to)}
                onTouchStart={() => prefetchRoute(to)}
                className={({ isActive }) =>
                  cn(
                    'flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm whitespace-nowrap transition',
                    isActive ? 'bg-primary/12 font-medium text-primary' : 'text-muted-foreground hover:bg-muted',
                  )
                }
              >
                <Icon className="size-4" aria-hidden /> {t(`nav.${key}`)}
                {onDemo(key) && (
                  <span
                    className="rounded-full bg-warn/30 px-1.5 text-[11px] leading-5 font-medium text-foreground/80"
                    data-testid={`nav-${key}-demo`}
                  >
                    {t('demo.chip')}
                  </span>
                )}
                {key === 'review' && toDecide > 0 && (
                  <span
                    className="num rounded-full bg-danger px-1.5 text-xs font-semibold text-danger-foreground"
                    data-testid="nav-review-badge"
                    data-unmasked
                    aria-label={t('review.banner', { count: toDecide })}
                  >
                    {toDecide}
                  </span>
                )}
              </NavLink>
            ),
          )}
        </nav>
        {/* Hidden while the tour runs (user feedback: the band covered what the tour points at); back once it ends. */}
        {demo && !touring && <DemoStrip />}
      </header>
      {/* At least a screen tall: the footer starts below the fold, so the Dashboard filling in after its first
          paint doesn't push a visible footer down (Lighthouse CLS). */}
      <main
        ref={mainRef}
        id="main"
        tabIndex={-1}
        className="relative mx-auto min-h-dvh w-full max-w-[1440px] flex-1 px-4 py-6 focus:outline-none"
      >
        <Fragment key={demo ? 'demo' : 'own'}>
          {/* Keyed by section: a short fade-in when you move between sections (not on tab changes inside one). */}
          <div
            key={routeKey}
            className={move.moved ? 'animate-page-in' : undefined}
            style={{ '--page-dx': `${move.dir * 20}px`, '--page-dy': move.dir === 0 ? '6px' : '0px' } as CSSProperties}
          >
            <Outlet />
          </div>
        </Fragment>
        {demo && <SampleWatermark label={t('demo.chip')} />}
      </main>
      {/* Bottom-right stack: the "new version" card, then the price-fetch pill (when running), then the support button. */}
      <div className="pointer-events-none fixed right-4 bottom-4 left-4 z-40 flex flex-col items-end gap-2">
        {update && <UpdatePrompt update={update} onDismiss={() => setUpdateDismissed(true)} />}
        <OfflinePill />
        <PerfJobPill />
        {!updateShowing && <SupportBubble />}
      </div>
      <RereadDialog />
      {touring && !importing && (
        <Suspense fallback={null}>
          <TourOverlay />
        </Suspense>
      )}
      {/* Extra bottom room on phones so the support button doesn't cover the disclaimer. */}
      <footer className="border-t px-4 pt-4 pb-20 text-center text-xs text-muted-foreground sm:pb-4">
        {t('app.disclaimer')} ·{' '}
        <NavLink to="/legal" className="underline underline-offset-2 hover:text-foreground" data-testid="legal-link">
          {t('app.legal')}
        </NavLink>
      </footer>
    </div>
  );
}
