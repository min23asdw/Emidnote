import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { prefetchData, prefetchRoute } from '@/app/routeLoaders';
import { useImportState } from '@/app/useHasDocuments';
import { usePerfJob } from '@/features/experimental/perfJobStore';
import { routeFor, TOUR_STEPS } from './steps';
import { useTour } from './tourStore';
import { useMediaQuery } from '@/lib/useMediaQuery';
import { NARROW_QUERY, useTarget, type Box } from './useTarget';
import { TourCard } from './TourCard';
import { HandIcon } from './HandIcon';
import './tour.css';

/** Spotlight padding around the target. */
const PAD = 8;
/** Gap between the card and the screen edge (1rem, as in TourCard's PLACE). */
const EDGE = 16;
/** Below this much visible target, the spotlight and the hand step aside instead of showing a sliver. */
const MIN_VISIBLE = 24;
/** How long the spotlight and the hand glide to a new stop; in between they follow the target with no lag. */
const GLIDE_MS = 800;
/** Phones: how long a new page is shown whole, its header tab lit, before the card comes back up. */
const INTRO_MS = 1_400;
/** The fingertip inside the 44 px hand (see HandIcon). */
const TIP = { x: 14.7, y: 3.7 };

interface Point {
  x: number;
  y: number;
}

/** Small targets: the middle. Large ones (a card, a chart): a spot near the top left, where their title is. */
function aim(b: Box): Point {
  const small = b.width < 220 && b.height < 120;
  return small
    ? { x: b.left + b.width / 2, y: b.top + b.height / 2 }
    : { x: b.left + Math.min(b.width * 0.3, 160), y: b.top + Math.min(b.height * 0.35, 56) };
}

/** The part of the target inside [top, bottom] of the screen; null when too little of it is left. */
function clip(b: Box, top: number, bottom: number): Box | null {
  const t = Math.max(b.top, top);
  const end = Math.min(b.top + b.height, bottom);
  return end - t < MIN_VISIBLE ? null : { ...b, top: t, height: end - t };
}

/** Height of the card, kept live as its content changes (a preview opening makes it taller). */
function useHeight(ref: React.RefObject<HTMLElement | null>): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setHeight(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return height;
}

/** Follows the header tab of the page at `path` while `on` (the page intro). */
function useTabBox(on: boolean, path: string): Box | null {
  const [box, setBox] = useState<Box | null>(null);
  useEffect(() => {
    if (!on) return;
    let frame = 0;
    let centred = false;
    const follow = () => {
      const tab = document.querySelector<HTMLElement>(`header nav a[href="${path}"]`);
      const r = tab?.getBoundingClientRect();
      if (tab && r && r.width > 0) {
        // The tab bar scrolls sideways on a phone: bring the tab to its middle, once.
        const nav = tab.closest('nav');
        if (nav && !centred) {
          const n = nav.getBoundingClientRect();
          nav.scrollBy({ left: r.left + r.width / 2 - (n.left + n.width / 2), behavior: 'smooth' });
          centred = true;
        }
        setBox((b) =>
          b && b.top === r.top && b.left === r.left && b.width === r.width && b.height === r.height
            ? b
            : { top: r.top, left: r.left, width: r.width, height: r.height },
        );
      }
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => {
      cancelAnimationFrame(frame);
      setBox(null);
    };
  }, [on, path]);
  return on ? box : null;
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
  const target = useTarget(step);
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
  const cardHeight = useHeight(cardRef);

  // Phones, on a page change (user feedback: "which page am I on?"): the card steps aside for a moment, the page is
  // seen whole and its header tab is lit; then the card comes back up and the tour goes on.
  const path = route.split('?')[0]!;
  const [seenPath, setSeenPath] = useState(path);
  const [intro, setIntro] = useState(false);
  if (path !== seenPath) {
    setSeenPath(path);
    setIntro(narrow);
  }
  useEffect(() => {
    if (!intro) return;
    const timer = window.setTimeout(() => setIntro(false), INTRO_MS);
    return () => clearTimeout(timer);
  }, [intro, index]);
  const tabBox = useTabBox(intro, path);

  const hidden = intro;
  const vh = typeof window === 'undefined' ? 800 : window.innerHeight;
  const vw = typeof window === 'undefined' ? 1200 : window.innerWidth;
  const sheetTop = hidden ? vh - PAD : vh - EDGE - cardHeight - PAD * 2;
  const box = intro ? tabBox : target.box && step.target ? clip(target.box, PAD, sheetTop) : target.box;
  const point = box ? aim(box) : null;
  // Where the hand was last: while the next page loads it fades out in place and then glides on, instead of jumping.
  const [lastPoint, setLastPoint] = useState<Point | null>(point);
  if (point && (point.x !== lastPoint?.x || point.y !== lastPoint.y)) setLastPoint(point);
  const handAt = point ?? lastPoint;

  // No target (yet): the spotlight shrinks to the middle, so the dim stays on and later grows onto the next target —
  // one continuous motion between pages (user feedback: the switch looked choppy).
  const spot = box
    ? { top: box.top - PAD, left: box.left - PAD, width: box.width + PAD * 2, height: box.height + PAD * 2 }
    : { top: vh / 2, left: vw / 2, width: 0, height: 0 };
  // Docked at the bottom whenever it points at something, on PC as on a phone (user feedback: it jumped between the
  // top and the bottom); only a stop with nothing to point at sits in the middle.
  const place = step.target ? 'bottom' : 'center';

  // The spotlight and the hand glide only when the stop (or the intro) changes. While the page scrolls they follow
  // at once: a transition restarted every frame made them trail behind and stutter (user feedback: laggy on PC).
  const [glideKey, setGlideKey] = useState(`${index}:${intro}`);
  const [glide, setGlide] = useState(false);
  if (glideKey !== `${index}:${intro}`) {
    setGlideKey(`${index}:${intro}`);
    setGlide(true);
  }
  useEffect(() => {
    if (!glide) return;
    const timer = window.setTimeout(() => setGlide(false), GLIDE_MS);
    return () => clearTimeout(timer);
  }, [glide, glideKey]);

  return (
    <div className="pointer-events-none fixed inset-0 z-[60]" data-testid="tour">
      {/* Invisible shield (user feedback: a stray click on Excel really downloaded the file). It catches every click
          and tap on the page; wheel and touch scrolling still reach the page underneath. */}
      <div className="pointer-events-auto absolute inset-0" aria-hidden data-testid="tour-shield" />
      <div className="tour-spot" data-empty={box ? undefined : ''} data-glide={glide || undefined} style={spot} />
      {box && (
        // Where the hand points goes on too (user feedback): a tap there is the same as Next.
        <div
          className="pointer-events-auto fixed cursor-pointer rounded-[14px]"
          style={spot}
          onClick={() => useTour.getState().next()}
          aria-hidden
          data-testid="tour-hit"
        />
      )}
      <div
        className="tour-hand"
        data-mode={step.tap ? 'tap' : 'point'}
        data-glide={glide || undefined}
        style={{
          opacity: point ? 1 : 0,
          transform: handAt ? `translate(${handAt.x - TIP.x}px, ${handAt.y - TIP.y}px)` : undefined,
        }}
        data-testid="tour-hand"
      >
        <span className="tour-ripple" />
        <HandIcon />
      </div>
      <TourCard ref={cardRef} hidden={hidden} step={step} index={index} target={target} place={place} own={own} />
    </div>
  );
}
