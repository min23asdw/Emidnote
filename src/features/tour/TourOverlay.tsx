import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { prefetchData, prefetchRoute } from '@/app/routeLoaders';
import { useImportState } from '@/app/useHasDocuments';
import { usePerfJob } from '@/features/experimental/perfJobStore';
import { routeFor, TOUR_STEPS } from './steps';
import { useTour } from './tourStore';
import { useMediaQuery } from '@/lib/useMediaQuery';
import { setPrewarm } from '@/lib/prewarm';
import { NARROW_QUERY, useTarget } from './useTarget';
import { useSpotlight } from './useSpotlight';
import { TourCard } from './TourCard';
import { HandIcon } from './HandIcon';
import './tour.css';

/** How long a new page's header tab is lit and tapped (on a phone the card steps aside meanwhile). */
const INTRO_MS = 1_400;
/** After this long on a stop the spotlight and the hand are still (a tap stop: its tap and preview are done too). */
const SETTLE_MS = 1_000;
const SETTLE_TAP_MS = 2_200;

/** The header tab of the page at `path` while `on` (the page intro); the spotlight follows its box. */
function useTabEl(on: boolean, path: string): HTMLElement | null {
  const [tab, setTab] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!on) return;
    let frame = 0;
    const look = () => {
      const el = document.querySelector<HTMLElement>(`header nav a[href="${path}"]`);
      const r = el?.getBoundingClientRect();
      if (!el || !r || r.width === 0) {
        frame = requestAnimationFrame(look);
        return;
      }
      // The tab bar scrolls sideways on a phone: bring the tab to its middle, once.
      const nav = el.closest('nav');
      if (nav) {
        const n = nav.getBoundingClientRect();
        nav.scrollBy({ left: r.left + r.width / 2 - (n.left + n.width / 2), behavior: 'smooth' });
      }
      setTab(el);
    };
    look();
    return () => {
      cancelAnimationFrame(frame);
      setTab(null);
    };
  }, [on, path]);
  return on ? tab : null;
}

/** Enter or Space goes on (user feedback). A focused button in the card (Back, Close, a section) acts natively. */
function onKey(e: KeyboardEvent): void {
  const s = useTour.getState();
  if (e.key === 'Escape') s.stop();
  else if (e.key === 'ArrowRight') s.next();
  else if (e.key === 'ArrowLeft') s.prev();
  else if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
    if (e.target instanceof Element && e.target.closest('button, a, input, select, textarea')) return;
    e.preventDefault();
    s.next();
  }
}

/**
 * The guided tour (user feedback): goes page by page — Dashboard, Transactions, Tax, Experimental, Import — dims the
 * page around what it talks about, and a hand points or taps; taps on export buttons show what the file looks like.
 */
export default function TourOverlay() {
  const index = useTour((s) => s.index);
  const step = TOUR_STEPS[index]!;
  const navigate = useNavigate();
  const imports = useImportState();
  const perfReady = usePerfJob().kind === 'ready';
  const own = !!imports?.documents;
  const route = routeFor(step, { documents: own, perf: perfReady });

  useEffect(() => {
    // Until the import count is known, stay put: no trip to the sample and straight back.
    if (imports === undefined) return;
    // A cross-fade between pages (View Transitions, where the browser has them) instead of a hard cut (user feedback).
    if (window.location.pathname + window.location.search !== route) navigate(route, { viewTransition: true });
    // The next stop's page code, fetched while this one is read: the switch then has nothing to wait for.
    const after = TOUR_STEPS[index + 1];
    if (after) {
      prefetchRoute(after.route.split('?')[0]!);
      // Its data too, read now and kept in memory; on the demo database while there is no import of the user's own.
      prefetchData(after.route, !own);
    }
  }, [route, imports, navigate, index, own]);

  // No import of the user's own: the demo database is built (a few hundred ms of import) as the tour starts, not when
  // its first page opens (user feedback: the switch to Transactions lagged).
  useEffect(() => {
    if (imports !== undefined && !own) prefetchData('/transactions', true);
  }, [imports, own]);

  useEffect(() => {
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Keyboard twin of the click shield: Tab and Enter can't reach the page's own buttons while the tour runs.
  useEffect(() => {
    const parts = [document.querySelector('header'), document.getElementById('main')];
    for (const el of parts) el?.setAttribute('inert', '');
    // Room to scroll the page's last buttons up past the phone's bottom sheet (see tour.css).
    document.documentElement.setAttribute('data-touring', '');
    return () => {
      for (const el of parts) el?.removeAttribute('inert');
      document.documentElement.removeAttribute('data-touring');
    };
  }, []);

  // Phones (user feedback: on mobile the card covered what it talked about): the card is a bottom sheet, and only the
  // part of the target above it is lit and pointed at.
  const narrow = useMediaQuery(NARROW_QUERY);
  const cardRef = useRef<HTMLElement>(null);
  const spotRef = useRef<HTMLDivElement>(null);
  const hitRef = useRef<HTMLDivElement>(null);
  const handRef = useRef<HTMLDivElement>(null);
  const refs = useMemo(() => ({ spot: spotRef, hit: hitRef, hand: handRef, card: cardRef }), []);

  // A page change (user feedback: "which page am I on?"): the hand taps the page's header tab first. On a phone the
  // card steps aside meanwhile, so the page is seen whole; on a PC it stays docked (user feedback: on PC the tour
  // never tapped the navbar, as the phone does).
  const path = route.split('?')[0]!;
  const [seenPath, setSeenPath] = useState(path);
  const [intro, setIntro] = useState(false);
  if (path !== seenPath) {
    setSeenPath(path);
    setIntro(true);
  }
  useEffect(() => {
    if (!intro) return;
    const timer = window.setTimeout(() => setIntro(false), INTRO_MS);
    return () => clearTimeout(timer);
  }, [intro, index]);
  const tabEl = useTabEl(intro, path);
  const target = useTarget(step, intro);

  const hidden = intro && narrow;
  useSpotlight(refs, {
    el: intro ? tabEl : target.el,
    selector: intro ? null : target.selector,
    clip: !intro && !!step.target,
    hidden,
    glideKey: `${index}:${intro}`,
  });
  // Once the stop is still, the page's charts further down are drawn ahead (see prewarm); never while anything moves.
  const settling = intro || target.seek === 'seeking';
  useEffect(() => {
    if (settling) return;
    const timer = window.setTimeout(() => setPrewarm(true), step.tap ? SETTLE_TAP_MS : SETTLE_MS);
    return () => {
      clearTimeout(timer);
      setPrewarm(false);
    };
  }, [settling, step, index]);

  // Docked at the bottom whenever it points at something, on PC as on a phone (user feedback: it jumped between the
  // top and the bottom); only a stop with nothing to point at sits in the middle.
  const place = step.target ? 'bottom' : 'center';

  return (
    <div className="pointer-events-none fixed inset-0 z-[60]" data-testid="tour">
      {/* Invisible shield (user feedback: a stray click on Excel really downloaded the file). It catches every click
          and tap on the page; wheel and touch scrolling still reach the page underneath. */}
      <div className="pointer-events-auto absolute inset-0" aria-hidden data-testid="tour-shield" />
      {/* Moved by useSpotlight, straight in the DOM, every frame. */}
      <div ref={spotRef} className="tour-spot" data-empty="" />
      {/* Where the hand points goes on too (user feedback): a tap there is the same as Next. */}
      <div
        ref={hitRef}
        className="tour-hit pointer-events-auto fixed cursor-pointer rounded-[14px]"
        onClick={() => useTour.getState().next()}
        aria-hidden
        data-testid="tour-hit"
      />
      <div ref={handRef} className="tour-hand" data-mode={step.tap || intro ? 'tap' : 'point'} data-testid="tour-hand">
        <span className="tour-ripple" />
        <HandIcon />
      </div>
      <TourCard ref={cardRef} hidden={hidden} paused={intro} step={step} index={index} target={target} place={place} own={own} />
    </div>
  );
}
