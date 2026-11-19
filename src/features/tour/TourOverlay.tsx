import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { prefetchRoute } from '@/app/routeLoaders';
import { TOUR_STEPS } from './steps';
import { useTour } from './tourStore';
import { useTarget, type Box } from './useTarget';
import { TourCard } from './TourCard';
import { HandIcon } from './HandIcon';
import './tour.css';

/** Spotlight padding around the target. */
const PAD = 8;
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

  useEffect(() => {
    // A cross-fade between pages (View Transitions, where the browser has them) instead of a hard cut (user feedback).
    if (window.location.pathname + window.location.search !== step.route)
      navigate(step.route, { viewTransition: true });
    // The next stop's page code, fetched while this one is read: the switch then has nothing to wait for.
    const after = TOUR_STEPS[index + 1];
    if (after) prefetchRoute(after.route.split('?')[0]!);
  }, [step.route, navigate, index]);

  useEffect(() => {
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Keyboard twin of the click shield: Tab and Enter can't reach the page's own buttons while the tour runs.
  useEffect(() => {
    const parts = [document.querySelector('header'), document.getElementById('main')];
    for (const el of parts) el?.setAttribute('inert', '');
    return () => {
      for (const el of parts) el?.removeAttribute('inert');
    };
  }, []);

  const box = target.box;
  const point = box ? aim(box) : null;
  // Where the hand was last: while the next page loads it fades out in place and then glides on, instead of jumping.
  const [lastPoint, setLastPoint] = useState<Point | null>(point);
  if (point && (point.x !== lastPoint?.x || point.y !== lastPoint.y)) setLastPoint(point);
  const handAt = point ?? lastPoint;

  const vh = typeof window === 'undefined' ? 800 : window.innerHeight;
  const vw = typeof window === 'undefined' ? 1200 : window.innerWidth;
  // No target (yet): the spotlight shrinks to the middle, so the dim stays on and later grows onto the next target —
  // one continuous motion between pages (user feedback: the switch looked choppy).
  const spot = box
    ? { top: box.top - PAD, left: box.left - PAD, width: box.width + PAD * 2, height: box.height + PAD * 2 }
    : { top: vh / 2, left: vw / 2, width: 0, height: 0 };
  // The card sits in the half the target is not in.
  const place = !box ? 'center' : box.top + box.height / 2 > vh / 2 ? 'top' : 'bottom';

  return (
    <div className="pointer-events-none fixed inset-0 z-[60]" data-testid="tour">
      {/* Invisible shield (user feedback: a stray click on Excel really downloaded the file). It catches every click
          and tap on the page; wheel and touch scrolling still reach the page underneath. */}
      <div className="pointer-events-auto absolute inset-0" aria-hidden data-testid="tour-shield" />
      <div className="tour-spot" data-empty={box ? undefined : ''} style={spot} />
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
        style={{
          opacity: point ? 1 : 0,
          transform: handAt ? `translate(${handAt.x - TIP.x}px, ${handAt.y - TIP.y}px)` : undefined,
        }}
        data-testid="tour-hand"
      >
        <span className="tour-ripple" />
        <HandIcon />
      </div>
      <TourCard step={step} index={index} target={target} place={place} />
    </div>
  );
}
