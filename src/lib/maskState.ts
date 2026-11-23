/**
 * Mask mode for formatted numbers (spec §9.2). Display formatters read this flag and print placeholders, so a shared
 * screen shows the page's structure but no amount. Set by prefs.setMask; exports and workers never read it (their own
 * module copies stay unmasked).
 *
 * Placeholders are drawn from Tifinagh (those letters that don't pass for a Latin one): they read as "some code"
 * where "xxx,xxx" read as nothing, yet almost no viewer can read them — and they carry no information anyway: each
 * glyph is picked by a hash of the real text and a salt drawn afresh every time the mode is turned on. So the same
 * value keeps the same glyphs while on (no flicker on re-render) but the glyphs say nothing about the value. They
 * render with the system's Tifinagh font (Windows Ebrima, Android Noto; others fall back), at the same line height
 * as digits.
 */
// export const MASK_GLYPHS = 'ᚠᚢᚦᚨᚲᚹᚺᚾᛃᛇᛈᛉᛊᛏᛜᛞᛟ'; // Elder Futhark runes
// export const MASK_GLYPHS = '፩፪፫፬፭፮፯፰፱'; // Ethiopic
export const MASK_GLYPHS = 'ⴳⴷⴹⴼⴽⵀⵃⵄⵇⵊⵖⵙⵛⵟⵣⵥ'; // Tifinagh
const glyphs = [...MASK_GLYPHS];

let masked = false;
let salt = 0;

const newSalt = (): number => crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;

export const setNumbersMasked = (on: boolean): void => {
  if (on && !masked) salt = newSalt();
  masked = on;
};
export const numbersMasked = (): boolean => masked;

/**
 * FNV-1a over the salt and the text, then MurmurHash3's final mix. FNV-1a alone spreads its low bits poorly, and
 * the glyph pick uses only those (`% 16`): for about one salt in eight, 20 different amounts showed as 10 or fewer
 * placeholders. The final mix spreads every input bit over the low bits.
 */
function hash(text: string): number {
  let h = (2166136261 ^ salt) >>> 0;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** `count` glyphs seeded by `key`; every position gets its own pick. */
function glyphRun(key: string, count: number, from = 0): string[] {
  return Array.from({ length: count }, (_, i) => glyphs[hash(`${key}#${from + i}`) % glyphs.length] ?? glyphs[0]!);
}

const keyOf = (v: unknown): string => (typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v));

/**
 * An amount: always "ggg,ggg", so the number of digits stays hidden. `seed` is the real value (or anything that
 * identifies it); it only picks which glyphs are shown.
 */
export const maskMoney = (seed: unknown): string => {
  const g = glyphRun(`m:${keyOf(seed)}`, 6);
  return `${g.slice(0, 3).join('')},${g.slice(3).join('')}`;
};

/** A short placeholder for axis ticks, chart labels and legends: "ggg". */
export const maskAxis = (seed: unknown): string => glyphRun(`a:${keyOf(seed)}`, 3).join('');

/**
 * Counts, scores and percentages keep their shape ("12.3" → "ⴷⵣ.ⵃ", "23%" → "ⵙⴼ%"): their length says nothing about
 * the money, and keeping it stops text from re-wrapping when the mode is toggled (a card grew a line, user feedback).
 * Amounts never do this: `maskMoney` is fixed so the number of digits stays hidden.
 */
export const maskDigits = (text: string): string => {
  let i = 0;
  return text.replace(/\d/g, () => glyphRun(`d:${text}`, 1, i++)[0]!);
};

/** A count or score shown as is, or with its digits masked. */
export const maskCount = (text: string | number): string => (masked ? maskDigits(String(text)) : String(text));

/**
 * A formatted decimal (`formatDec` output) as a placeholder of fixed shape: amounts (2 places) as `maskMoney`, units,
 * prices and rates as "ggg." plus one glyph per decimal place. Fixed, not shape-kept, so the integer part's length
 * doesn't give away the order of magnitude (units × price would rebuild the amount's).
 */
export const maskDec = (text: string, places: number): string => {
  if (places === 2) return maskMoney(text);
  const int = glyphRun(`u:${text}`, 3).join('');
  return places > 0 ? `${int}.${glyphRun(`u:${text}`, places, 3).join('')}` : int;
};
