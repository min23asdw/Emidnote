import type { EmidDB } from '@/db/dexie';
import type { Transaction } from '@/domain/types';
import { sectorOf } from '@/config/sectors';
import {
  assignColors,
  EMPTY_STORE,
  SECTOR_HUE,
  setSector,
  type SectorKey,
  type TickerColorStore,
} from './tickerColors';

export const COLORS_KEY = 'tickerColors';

const HEX = /^#[0-9a-f]{6}$/i;
const isSector = (s: unknown): s is SectorKey =>
  s === 'Unknown' || (typeof s === 'string' && Object.hasOwn(SECTOR_HUE, s));

/** The stored colours, or an empty store when missing or malformed (kv holds untyped values). */
export async function readColorStore(db: EmidDB): Promise<TickerColorStore> {
  const v = (await db.kv.get(COLORS_KEY))?.value as Partial<TickerColorStore> | undefined;
  if (!v || typeof v !== 'object') return EMPTY_STORE;
  return {
    auto: v.auto && typeof v.auto === 'object' ? v.auto : {},
    user: Object.fromEntries(Object.entries(v.user ?? {}).filter(([, c]) => typeof c === 'string' && HEX.test(c))),
    sectors: Object.fromEntries(Object.entries(v.sectors ?? {}).filter(([, s]) => isSector(s))) as Record<
      string,
      SectorKey
    >,
    rev: typeof v.rev === 'number' ? v.rev : 0,
  };
}

/** Every ticker that has a counted trade, with its sector (options by their underlying). */
export function tickersOf(txs: readonly Transaction[]): { symbol: string; sector: SectorKey }[] {
  const out = new Map<string, SectorKey>();
  for (const t of txs) {
    if (t.excludedReason || out.has(t.symbol)) continue;
    out.set(t.symbol, sectorOf(t.symbol, t.option?.underlying) ?? 'Unknown');
  }
  return [...out].map(([symbol, sector]) => ({ symbol, sector }));
}

/** Give new tickers their colour and store it. Existing colours never change; `rev` is not bumped. */
export async function ensureColors(db: EmidDB, txs: readonly Transaction[]): Promise<TickerColorStore> {
  const store = await readColorStore(db);
  const next = assignColors(store, tickersOf(txs));
  if (next !== store) await db.kv.put({ key: COLORS_KEY, value: next });
  return next;
}

/** A user's colour for one ticker (`null` = back to the automatic colour). Bumps `rev` so charts redraw. */
export async function setUserColor(db: EmidDB, symbol: string, color: string | null): Promise<void> {
  await db.transaction('rw', db.kv, async () => {
    const store = await readColorStore(db);
    const { [symbol]: _old, ...user } = store.user;
    if (color !== null && !HEX.test(color)) throw new Error('not a #rrggbb colour');
    await db.kv.put({
      key: COLORS_KEY,
      value: { ...store, user: color === null ? user : { ...user, [symbol]: color }, rev: store.rev + 1 },
    });
  });
}

/** The user's sector for a ticker; its colour moves to that sector's tone. */
export async function setTickerSector(db: EmidDB, symbol: string, sector: SectorKey): Promise<void> {
  if (!isSector(sector)) throw new Error('unknown sector');
  await db.transaction('rw', db.kv, async () => {
    const store = await readColorStore(db);
    await db.kv.put({ key: COLORS_KEY, value: setSector(store, symbol, sector) });
  });
}

/** Sectors for the Dashboard: the user's choice, else the bundled table. */
export const sectorOverrides = (store: TickerColorStore): Record<string, SectorKey> => ({
  ...Object.fromEntries(Object.entries(store.auto).map(([s, a]) => [s, a.sector])),
  ...store.sectors,
});

/** Drop every user colour. */
export async function resetUserColors(db: EmidDB): Promise<void> {
  await db.transaction('rw', db.kv, async () => {
    const store = await readColorStore(db);
    await db.kv.put({ key: COLORS_KEY, value: { ...store, user: {}, rev: store.rev + 1 } });
  });
}
