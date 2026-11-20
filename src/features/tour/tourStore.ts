import { create } from 'zustand';
import { readPref, writePref } from '@/lib/safeStorage';
import { TOUR_STEPS } from './steps';

/** Set once the tour has run (by hand or on the first visit): it opens by itself only once. */
export const TOUR_SEEN_KEY = 'emidnote.tourSeen';
/** Auto-advance on or off, kept between tours. */
export const TOUR_AUTO_KEY = 'emidnote.tourAuto';
/** Auto-advance: how long each stop stays before the tour moves on by itself. */
export const AUTO_NEXT_MS = 5_000;

/**
 * The guided tour (user feedback: "พาชม" what the app does, with a hand that taps). Kept tiny and in the main bundle so
 * any page can start it; the overlay itself is loaded only once the tour runs.
 */
interface TourState {
  active: boolean;
  index: number;
  /** Moves to the next stop by itself every AUTO_NEXT_MS (user feedback); the play/pause button turns it off. */
  auto: boolean;
  toggleAuto(): void;
  start(): void;
  next(): void;
  prev(): void;
  stop(): void;
  goTo(index: number): void;
}

const last = TOUR_STEPS.length - 1;

export const useTour = create<TourState>((set) => ({
  active: false,
  index: 0,
  auto: readPref(TOUR_AUTO_KEY, true),
  toggleAuto: () =>
    set((s) => {
      writePref(TOUR_AUTO_KEY, !s.auto);
      return { auto: !s.auto };
    }),
  start: () => {
    writePref(TOUR_SEEN_KEY, true);
    set({ active: true, index: 0 });
  },
  next: () => set((s) => (s.index >= last ? { active: false, index: 0 } : { index: s.index + 1 })),
  prev: () => set((s) => ({ index: Math.max(0, s.index - 1) })),
  stop: () => set({ active: false, index: 0 }),
  goTo: (index) => set({ index: Math.min(Math.max(0, index), last) }),
}));

export const startTour = (): void => useTour.getState().start();

/**
 * First visit (user feedback): the tour opens by itself at step 1, once. Not for someone who already has documents
 * (they know the app), and not on the legal page.
 */
export function startTourOnFirstVisit(hasDocuments: boolean, page: string): void {
  if (hasDocuments || page === 'legal' || readPref(TOUR_SEEN_KEY, false)) return;
  startTour();
}
