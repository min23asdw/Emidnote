/**
 * The dashboard worker's database version: "<data>|<tax>|<colours>". The data part covers transactions, documents,
 * cancellations, dividends and corporate actions (an expensive full read); the tax part the Tax page's years, settings,
 * cash movements and BOT rates (small tables); the colour part the ticker colour revision. The worker re-reads only
 * the part that changed, so a Tax page autosave does not re-read the whole ledger.
 */

export type ReloadKind = 'none' | 'colors' | 'tax' | 'all';

export const dbVersion = (data: string, tax: string, colorRev: number | string): string => `${data}|${tax}|${colorRev}`;

const parts = (v: string): [string, string, string] => {
  const [data = '', tax = '', colors = ''] = v.split('|');
  return [data, tax, colors];
};

export const dataPart = (v: string): string => parts(v)[0];

/** The same data part: what the nav badge and the Experimental ledger depend on. */
export const sameData = (a: string, b: string): boolean => dataPart(a) === dataPart(b);

/** What the worker must re-read to go from the snapshot at `prev` to `next`. */
export function reloadKind(prev: string, next: string): ReloadKind {
  if (prev === next) return 'none';
  const [d0, t0] = parts(prev);
  const [d1, t1] = parts(next);
  if (!prev || d0 !== d1) return 'all';
  return t0 !== t1 ? 'tax' : 'colors';
}
