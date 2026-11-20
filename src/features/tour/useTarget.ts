import { useEffect, useState } from 'react';
import type { TourStep } from './steps';
import { clearPick, openSale, pickSale, PICK_ATTR, type PickedSale } from './pickSale';

export interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

export type Seek = 'seeking' | 'found' | 'missing';

export interface TargetState {
  seek: Seek;
  /** The element found; the spotlight follows its box every frame (see useSpotlight), React doesn't. */
  el: HTMLElement | null;
  /** Finds the element again if the page re-renders it (the old one leaves the DOM). */
  selector: string | null;
  /** The hand has tapped: the preview (or the opened sale) shows. */
  tapped: boolean;
  sale: PickedSale | null;
}

/** Long enough for the demo database to seed on a first visit (a few seconds) and the charts to load. */
const SEEK_MS = 20_000;
/** Hand travel (800 ms) plus the press inside the first tap. */
const TAP_AT_MS = 1_500;

/** Phones: narrower layout of the card (see TourOverlay); targets go just below the header on every screen. */
export const NARROW_QUERY = '(max-width: 639px)';
/** Room between the sticky header and the target. */
const NARROW_GAP = 16;
/** The page has not scrolled for this many frames: a glide is over (or never started), so a drift is the page's own. */
const STILL_FRAMES = 6;
/** A target further than this from where bring put it has drifted. */
const DRIFT_PX = 4;

/** The page the last target was found on: a target on a new page is jumped to, not scrolled to. */
let lastPage = '';

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function visible(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

/**
 * Scrolls the target to just below the sticky header, so the card docked at the bottom covers as little of it as it
 * can (user feedback: the card sat on top of what it talked about).
 */
function bring(el: HTMLElement, behavior: ScrollBehavior): void {
  window.scrollTo({ top: placeFor(el), behavior });
}

/** The scroll that puts the target just below the sticky header, within what the page can scroll. */
function placeFor(el: HTMLElement): number {
  const head = Math.max(0, document.querySelector('header')?.getBoundingClientRect().bottom ?? 0);
  const top = window.scrollY + el.getBoundingClientRect().top - head - NARROW_GAP;
  const max = document.documentElement.scrollHeight - window.innerHeight;
  return Math.min(Math.max(0, top), Math.max(0, max));
}

/**
 * Keeps the target where bring put it for the rest of the stop (user feedback: on a phone it ended up under the header,
 * the page still moving after it was brought in). Idle while the page is still: it wakes only on a scroll, a resize or
 * the page changing height, checks once the page has stopped, then sleeps again. Off for good once the user scrolls.
 */
function pin(get: () => HTMLElement | null): () => void {
  let frame = 0;
  let lastY = window.scrollY;
  let still = 0;
  let user = false;
  const tick = () => {
    frame = 0;
    if (user) return;
    const y = window.scrollY;
    if (y !== lastY) {
      lastY = y;
      still = 0;
    } else if (++still >= STILL_FRAMES) {
      // Still: one check, then sleep until the next wake.
      const el = get();
      if (!el?.isConnected) return;
      const goal = placeFor(el);
      if (Math.abs(goal - y) <= DRIFT_PX) return;
      window.scrollTo({ top: goal, behavior: 'instant' });
      still = 0;
    }
    frame = requestAnimationFrame(tick);
  };
  const wake = () => {
    still = 0;
    if (!frame && !user) frame = requestAnimationFrame(tick);
  };
  // A swipe inside the card scrolls the card, not the page.
  const onUser = (e: Event) => {
    if (!(e.target instanceof Element && e.target.closest('.tour-card'))) user = true;
  };
  const opts = { passive: true } as const;
  window.addEventListener('wheel', onUser, opts);
  window.addEventListener('touchmove', onUser, opts);
  window.addEventListener('scroll', wake, opts);
  window.addEventListener('resize', wake, opts);
  const grow = new ResizeObserver(wake);
  grow.observe(document.body);
  wake();
  return () => {
    cancelAnimationFrame(frame);
    grow.disconnect();
    window.removeEventListener('wheel', onUser);
    window.removeEventListener('touchmove', onUser);
    window.removeEventListener('scroll', wake);
    window.removeEventListener('resize', wake);
  };
}

const initial = (step: TourStep): TargetState => ({
  seek: step.target ? 'seeking' : 'found',
  el: null,
  selector: null,
  tapped: false,
  sale: null,
});

/**
 * Finds the step's element once its page has rendered it, scrolls it into view and runs the step's tap. Following its
 * box (scroll, resize, charts filling in) is useSpotlight's; here a light check keeps it in view (see pin). The page is
 * never changed except for opening one sale. While `paused` (the page intro lights the header tab) the tap waits.
 */
export function useTarget(step: TourStep, paused = false): TargetState {
  // Tagged with its step: a new step starts from a fresh state without a reset inside the effect.
  const [tagged, setTagged] = useState<{ step: TourStep; state: TargetState }>(() => ({ step, state: initial(step) }));
  const state = tagged.step === step ? tagged.state : initial(step);

  useEffect(() => {
    if (!step.target) return;
    const setState = (fn: (s: TargetState) => TargetState) =>
      setTagged((t) => {
        const prev = t.step === step ? t.state : initial(step);
        const next = fn(prev);
        return next === prev && t.step === step ? t : { step, state: next };
      });
    let selector = step.target;
    let poll = 0;
    let unpin = () => {};
    const started = Date.now();
    // A new page (user feedback: page changes lagged): it keeps the old page's scroll, so a smooth scroll from there
    // took up to half a second. The page has just faded in, so a jump goes unseen; within a page it still glides.
    const glide: ScrollBehavior = reducedMotion() ? 'instant' : 'smooth';

    const found = (el: HTMLElement, sale: PickedSale | null) => {
      // Read here, not when the step starts: the tour navigates to the new page only after that.
      const page = window.location.pathname;
      bring(el, page === lastPage ? glide : 'instant');
      lastPage = page;
      unpin = pin(() => (el.isConnected ? el : document.querySelector<HTMLElement>(selector)));
      setState((s) => ({ ...s, seek: 'found', el, selector, sale }));
    };

    const look = () => {
      if (step.action === 'openSale') {
        const sale = pickSale();
        if (sale) {
          selector = `[${PICK_ATTR}]`;
          return found(sale.el, sale);
        }
      } else {
        const el = document.querySelector(selector);
        if (visible(el)) return found(el, null);
      }
      if (Date.now() - started > SEEK_MS) {
        setState((s) => ({ ...s, seek: 'missing' }));
        return;
      }
      // Checked every frame, so the target is lit the moment the page draws it.
      poll = requestAnimationFrame(look);
    };
    look();

    return () => {
      cancelAnimationFrame(poll);
      unpin();
      if (step.action === 'openSale') clearPick();
    };
  }, [step]);

  // The tap, once the target is found and the page intro is over (user feedback: the PC intro taps the header tab first).
  const ready = state.seek === 'found' && !!state.el;
  const sale = state.sale;
  useEffect(() => {
    if (!step.tap || !ready || paused) return;
    const glide: ScrollBehavior = reducedMotion() ? 'instant' : 'smooth';
    let follow = 0;
    const timer = window.setTimeout(() => {
      if (sale) {
        openSale(sale);
        // The card grows downwards as it opens: bring the purchases into view too.
        follow = window.setTimeout(() => bring(sale.el, glide), 60);
      }
      setTagged((t) => (t.step === step ? { step, state: { ...t.state, tapped: true } } : t));
    }, TAP_AT_MS);
    return () => {
      clearTimeout(timer);
      clearTimeout(follow);
    };
  }, [step, ready, paused, sale]);

  return state;
}
