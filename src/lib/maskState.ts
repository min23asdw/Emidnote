/**
 * Mask mode for formatted numbers (spec §9.2). Display formatters read this flag and print fixed placeholders, so a
 * shared screen shows the page's structure but no amount — and, being fixed width, not even how many digits it has.
 * Set by prefs.setMask; exports and workers never read it (their own module copies stay unmasked).
 */
let masked = false;

export const setNumbersMasked = (on: boolean): void => {
  masked = on;
};
export const numbersMasked = (): boolean => masked;

export const MASK = { money: 'xxx,xxx', axis: 'xxx' } as const;

/**
 * Counts, scores and percentages keep their shape ("12.3" → "xx.x", "23%" → "xx%"): their length says nothing about
 * the money, and keeping it stops text from re-wrapping when the mode is toggled (a card grew a line, user feedback).
 * Amounts never do this: `MASK.money` is fixed so the number of digits stays hidden.
 */
export const maskDigits = (text: string): string => text.replace(/\d/g, 'x');

/** A count or score shown as is, or with its digits masked. */
export const maskCount = (text: string | number): string => (masked ? maskDigits(String(text)) : String(text));
