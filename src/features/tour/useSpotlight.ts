import { useEffect, useLayoutEffect, useRef } from 'react';
import type { Box } from './useTarget';

/** Spotlight padding around the target. */
export const PAD = 8;
/** Gap between the card and the screen edge (1rem, as in TourCard's PLACE). */
const EDGE = 16;
/** Below this much visible target, the spotlight and the hand step aside instead of showing a sliver. */
const MIN_VISIBLE = 24;
/** How long the spotlight glides to a new stop. */
const SPOT_MS = 450;
/**
 * A new stop whose target isn't on screen yet: the spotlight and the hand hold where they were this long before
 * shrinking away (user feedback: shrinking at once and turning back when the target showed a moment later jerked).
 */
const HOLD_MS = 700;
/** How long the hand glides to a new stop. */
const HAND_MS = 800;
/** The fingertip inside the 44 px hand (see HandIcon). */
const TIP = { x: 14.7, y: 3.7 };

interface Point {
  x: number;
  y: number;
}

export interface SpotlightInput {
  /** What to light: the step's target, or the header tab during a phone's page intro. */
  el: HTMLElement | null;
  /** Looks the element up again when the page has replaced it. */
  selector: string | null;
  /** Light only the part above the card (the card is a bottom sheet); off during the page intro. */
  clip: boolean;
  /** The card has slid below the screen. */
  hidden: boolean;
  /** Changes when the stop (or the intro) changes: the spotlight and the hand glide to the new place. */
  glideKey: string;
}

export interface SpotlightRefs {
  spot: React.RefObject<HTMLDivElement | null>;
  hit: React.RefObject<HTMLDivElement | null>;
  hand: React.RefObject<HTMLDivElement | null>;
  card: React.RefObject<HTMLElement | null>;
}

/** Small targets: the middle. Large ones (a card, a chart): a spot near the top left, where their title is. */
function aim(b: Box): Point {
  const small = b.width < 220 && b.height < 120;
  return small
    ? { x: b.left + b.width / 2, y: b.top + b.height / 2 }
    : { x: b.left + Math.min(b.width * 0.3, 160), y: b.top + Math.min(b.height * 0.35, 56) };
}

/** The part of the target inside [top, bottom] of the screen; null when too little of it is left. */
function clipBox(b: Box, top: number, bottom: number): Box | null {
  const t = Math.max(b.top, top);
  const end = Math.min(b.top + b.height, bottom);
  return end - t < MIN_VISIBLE ? null : { ...b, top: t, height: end - t };
}

function readBox(el: HTMLElement | null): Box | null {
  if (!el?.isConnected) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? { top: r.top, left: r.left, width: r.width, height: r.height } : null;
}

/** As the card's CSS: cubic-bezier(0.22, 1, 0.36, 1) is close to an ease-out quint. */
const easeOut = (t: number) => 1 - (1 - t) ** 5;
const easeInOut = (t: number) => (t < 0.5 ? 16 * t ** 5 : 1 - (-2 * t + 2) ** 5 / 2);
const mix = (a: number, b: number, e: number) => a + (b - a) * e;
const mixBox = (a: Box, b: Box, e: number): Box => ({
  top: mix(a.top, b.top, e),
  left: mix(a.left, b.left, e),
  width: mix(a.width, b.width, e),
  height: mix(a.height, b.height, e),
});

/** A glide from where it was shown to a live, moving goal: each frame mixes towards the goal's place in that frame. */
interface Glide<T> {
  from: T | null;
  shown: T | null;
  t0: number;
}

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Writes a style only when it changed: an unchanged write still costs a style recalculation. */
function put(el: HTMLElement, cache: Map<string, string>, prop: string, value: string): void {
  if (cache.get(prop) === value) return;
  cache.set(prop, value);
  el.style.setProperty(prop, value);
}

/**
 * The spotlight, its click area and the hand, moved in one animation frame loop that writes their styles straight to
 * the DOM (user feedback: the frame stuttered between stops, and page changes lagged). React renders none of it per
 * frame; every frame reads the layout once and then writes, and moves are transforms. A glide aims at where the
 * target is in that frame, so a page that scrolls underneath never restarts it.
 */
export function useSpotlight(refs: SpotlightRefs, input: SpotlightInput): void {
  const live = useRef(input);
  useLayoutEffect(() => {
    live.current = input;
  });

  useEffect(() => {
    const caches = { spot: new Map<string, string>(), hit: new Map<string, string>(), hand: new Map<string, string>() };
    const spotGlide: Glide<Box> = { from: null, shown: null, t0: 0 };
    const handGlide: Glide<Point> = { from: null, shown: null, t0: 0 };
    let key = live.current.glideKey;
    let had = false;
    /** When the target went missing (a new stop still seeking): the spotlight holds until HOLD_MS after this. */
    let lostAt = 0;
    let held = false;
    let lastPoint: Point | null = null;
    let frame = 0;
    let found: HTMLElement | null = null;
    let foundFrom: HTMLElement | null = null;

    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const { el, selector, clip, hidden, glideKey } = live.current;
      // The element the step found; if the page re-rendered it, the new one (a lookup only then, not every frame).
      if (el !== foundFrom) {
        foundFrom = el;
        found = el;
      }
      if (found && !found.isConnected && selector) found = document.querySelector<HTMLElement>(selector) ?? found;
      const { spot, hit, hand, card } = { spot: refs.spot.current, hit: refs.hit.current, hand: refs.hand.current, card: refs.card.current };
      if (!spot || !hit || !hand) return;

      // Read: all layout reads first, then only writes (no read after a write inside the frame).
      const vh = window.innerHeight;
      const vw = window.innerWidth;
      let box = readBox(found);
      if (box && clip) {
        const sheetTop = hidden ? vh - PAD : vh - EDGE - (card?.offsetHeight ?? 0) - PAD * 2;
        box = clipBox(box, PAD, sheetTop);
      }

      // No target yet: hold the last place for a moment, as the next one usually shows up within it.
      if (box) lostAt = 0;
      else if (!lostAt || glideKey !== key) lostAt = now;
      const hold = !box && !!spotGlide.shown && spotGlide.shown.width > 0 && now - lostAt < HOLD_MS;

      // A new stop, the target showing up (after a page change) or the hold running out: glide from where it is shown.
      const motion = !reducedMotion();
      if (glideKey !== key || !!box !== had || hold !== held) {
        key = glideKey;
        spotGlide.from = spotGlide.shown;
        spotGlide.t0 = now;
        handGlide.from = handGlide.shown;
        handGlide.t0 = now;
      }
      had = !!box;
      held = hold;

      // No target (yet): the spotlight shrinks to the middle, so the dim stays on and later grows onto the next one.
      const goal = box
        ? { top: box.top - PAD, left: box.left - PAD, width: box.width + PAD * 2, height: box.height + PAD * 2 }
        : hold
          ? spotGlide.shown!
          : { top: vh / 2, left: vw / 2, width: 0, height: 0 };
      const st = motion && spotGlide.from ? Math.min(1, (now - spotGlide.t0) / SPOT_MS) : 1;
      const shown = st < 1 && spotGlide.from ? mixBox(spotGlide.from, goal, easeOut(st)) : goal;
      spotGlide.shown = shown;

      const point = box ? aim(box) : null;
      if (point) lastPoint = point;
      // While the next page loads the hand fades out where it was and then glides on, instead of jumping.
      const handGoal = point ?? lastPoint;
      let handAt: Point | null = null;
      if (handGoal) {
        const ht = motion && handGlide.from ? Math.min(1, (now - handGlide.t0) / HAND_MS) : 1;
        handAt =
          ht < 1 && handGlide.from
            ? { x: mix(handGlide.from.x, handGoal.x, easeInOut(ht)), y: mix(handGlide.from.y, handGoal.y, easeInOut(ht)) }
            : handGoal;
        handGlide.shown = handAt;
      }

      // Write.
      const move = `translate3d(${shown.left.toFixed(1)}px, ${shown.top.toFixed(1)}px, 0)`;
      const w = `${shown.width.toFixed(1)}px`;
      const h = `${shown.height.toFixed(1)}px`;
      put(spot, caches.spot, 'transform', move);
      put(spot, caches.spot, 'width', w);
      put(spot, caches.spot, 'height', h);
      if (box || hold) {
        if (spot.hasAttribute('data-empty')) spot.removeAttribute('data-empty');
      } else if (!spot.hasAttribute('data-empty')) spot.setAttribute('data-empty', '');
      // The click area is where the target is, at once: a click there mid-glide still goes on.
      put(hit, caches.hit, 'display', box ? 'block' : 'none');
      put(hit, caches.hit, 'transform', `translate3d(${goal.left.toFixed(1)}px, ${goal.top.toFixed(1)}px, 0)`);
      put(hit, caches.hit, 'width', `${goal.width.toFixed(1)}px`);
      put(hit, caches.hit, 'height', `${goal.height.toFixed(1)}px`);
      put(hand, caches.hand, 'opacity', point || hold ? '1' : '0');
      if (handAt) {
        const hx = (handAt.x - TIP.x).toFixed(1);
        const hy = (handAt.y - TIP.y).toFixed(1);
        put(hand, caches.hand, 'transform', `translate3d(${hx}px, ${hy}px, 0)`);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [refs]);
}
