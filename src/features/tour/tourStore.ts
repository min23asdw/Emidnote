import { create } from 'zustand';
import { TOUR_STEPS } from './steps';

/**
 * The guided tour (user feedback: "พาชม" what the app does, with a hand that taps). Kept tiny and in the main bundle so
 * any page can start it; the overlay itself is loaded only once the tour runs.
 */
interface TourState {
  active: boolean;
  index: number;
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
  start: () => set({ active: true, index: 0 }),
  next: () => set((s) => (s.index >= last ? { active: false, index: 0 } : { index: s.index + 1 })),
  prev: () => set((s) => ({ index: Math.max(0, s.index - 1) })),
  stop: () => set({ active: false, index: 0 }),
  goTo: (index) => set({ index: Math.min(Math.max(0, index), last) }),
}));

export const startTour = (): void => useTour.getState().start();
