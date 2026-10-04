import { create } from 'zustand';

/**
 * Tax page state that is deliberately not stored: the draft 2-year simulation (spec §7.1) switches off when the tab
 * closes, so nobody plans on a rule that is not law because of a setting they forgot.
 */
interface TaxSession {
  draftTwoYear: boolean;
  setDraftTwoYear(on: boolean): void;
}

export const useTaxSession = create<TaxSession>((set) => ({
  draftTwoYear: false,
  setDraftTwoYear: (draftTwoYear) => set({ draftTwoYear }),
}));
