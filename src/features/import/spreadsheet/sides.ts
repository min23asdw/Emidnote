import { cellText } from './parseNumber';
import type { Cell, SideChoice, SideMap } from './types';

/** Side words compare lower-case without spaces or dots (`B.`, ` Buy `). */
export const sideKey = (raw: string): string => raw.toLowerCase().replace(/[\s.]/g, '');

const WORDS: Record<SideChoice, readonly string[]> = {
  BUY: ['buy', 'b', 'bought', 'purchase', 'long', 'ซื้อ', 'รับซื้อ', 'ซื้อหุ้น'],
  SEL: ['sel', 'sell', 's', 'sold', 'sale', 'short', 'ขาย', 'ขายหุ้น'],
  REW: ['rew', 'reward', 'rewards', 'รางวัล'],
  EXC: ['exc', 'exercise', 'exercised'],
  EXP: ['exp', 'expire', 'expired'],
  SPLIT: ['split', 'stocksplit'],
  ADJ: ['adj', 'adjustment', 'adjust'],
  SKIP: ['div', 'dividend', 'dividends', 'wht', 'ปันผล', 'เงินปันผล', 'ภาษี'],
};

/** What a side word most likely means, or undefined when it is not a known word (the user assigns it). */
export function guessSide(raw: string): SideChoice | undefined {
  const k = sideKey(raw);
  for (const [choice, words] of Object.entries(WORDS) as [SideChoice, readonly string[]][]) {
    if (words.includes(k)) return choice;
  }
  return undefined;
}

export interface SideValue {
  /** The text as it appears first in the file. */
  raw: string;
  key: string;
  count: number;
}

/** The distinct side words in a column, most frequent first, so the user can assign each one. */
export function distinctSides(cells: readonly Cell[]): SideValue[] {
  const seen = new Map<string, SideValue>();
  for (const c of cells) {
    const raw = cellText(c).trim();
    if (!raw) continue;
    const key = sideKey(raw);
    const prev = seen.get(key);
    seen.set(key, prev ? { ...prev, count: prev.count + 1 } : { raw, key, count: 1 });
  }
  return [...seen.values()].sort((a, b) => b.count - a.count || a.raw.localeCompare(b.raw));
}

/** Known words get their meaning; ones kept from `previous` (a saved template, an earlier choice) are not overwritten. */
export function defaultSideMap(values: readonly SideValue[], previous: SideMap = {}): SideMap {
  const out: SideMap = {};
  for (const v of values) {
    const choice = previous[v.key] ?? guessSide(v.raw);
    if (choice) out[v.key] = choice;
  }
  return out;
}

export const isTxType = (c: SideChoice): c is Exclude<SideChoice, 'SKIP'> => c !== 'SKIP';
