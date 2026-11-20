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
  box: Box | null;
  /** The hand has tapped: the preview (or the opened sale) shows. */
  tapped: boolean;
  sale: PickedSale | null;
}

/** Long enough for the demo database to seed on a first visit (a few seconds) and the charts to load. */
const SEEK_MS = 20_000;
const POLL_MS = 150;
/** Hand travel (800 ms) plus the press inside the first tap. */
const TAP_AT_MS = 1_500;

/** Phones: the tour card is a bottom sheet (see TourOverlay), so targets go to the top of the screen, not the middle. */
export const NARROW_QUERY = '(max-width: 639px)';
/** Room between the sticky header and the target on a phone. */
const NARROW_GAP = 16;

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function visible(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

/**
 * Scrolls the target into view. Wide screens: the middle. Phones: just below the sticky header, so the bottom sheet
 * covers as little of it as it can (user feedback: on mobile the card sat on top of what it talked about).
 */
function bring(el: HTMLElement, behavior: ScrollBehavior): void {
  const narrow = typeof matchMedia === 'function' && matchMedia(NARROW_QUERY).matches;
  if (!narrow) {
    el.scrollIntoView({ block: 'center', behavior });
    return;
  }
  const head = Math.max(0, document.querySelector('header')?.getBoundingClientRect().bottom ?? 0);
  const top = window.scrollY + el.getBoundingClientRect().top - head - NARROW_GAP;
  window.scrollTo({ top: Math.max(0, top), behavior });
}

const same = (a: Box | null, b: DOMRect) =>
  !!a &&
  Math.abs(a.top - b.top) < 0.5 &&
  Math.abs(a.left - b.left) < 0.5 &&
  Math.abs(a.width - b.width) < 0.5 &&
  Math.abs(a.height - b.height) < 0.5;

const initial = (step: TourStep): TargetState => ({
  seek: step.target ? 'seeking' : 'found',
  box: null,
  tapped: false,
  sale: null,
});

/**
 * Finds the step's element once its page has rendered it, scrolls it into view, follows it on every frame (scroll,
 * resize, charts filling in) and runs the step's tap. The page is never changed except for opening one sale.
 */
export function useTarget(step: TourStep): TargetState {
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
    let frame = 0;
    let poll = 0;
    let tapTimer = 0;
    const started = Date.now();
    const behavior: ScrollBehavior = reducedMotion() ? 'auto' : 'smooth';

    const follow = () => {
      const el = document.querySelector(selector);
      if (visible(el)) {
        const r = el.getBoundingClientRect();
        setState((s) =>
          same(s.box, r) ? s : { ...s, box: { top: r.top, left: r.left, width: r.width, height: r.height } },
        );
      }
      frame = requestAnimationFrame(follow);
    };

    const found = (el: HTMLElement, sale: PickedSale | null) => {
      bring(el, behavior);
      setState((s) => ({ ...s, seek: 'found', sale }));
      frame = requestAnimationFrame(follow);
      if (!step.tap) return;
      tapTimer = window.setTimeout(() => {
        if (sale) {
          openSale(sale);
          // The card grows downwards as it opens: bring the purchases into view too.
          window.setTimeout(() => bring(sale.el, behavior), 60);
        }
        setState((s) => ({ ...s, tapped: true }));
      }, TAP_AT_MS);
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
      poll = window.setTimeout(look, POLL_MS);
    };
    look();

    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(poll);
      clearTimeout(tapTimer);
      if (step.action === 'openSale') clearPick();
    };
  }, [step]);

  return state;
}
