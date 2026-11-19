import { z } from 'zod';

/** Tile widths on the 12-column grid (lg and up); below lg every tile is full width. */
export const WIDTHS = [4, 6, 8, 12] as const;
export type TileWidth = (typeof WIDTHS)[number];

/** A tile the page offers: its stable id and its default size. The list order is the default order. */
export interface TileDef {
  id: string;
  w: TileWidth;
  /** Spans two rows, so smaller tiles stack beside it. */
  tall?: boolean;
}

export interface Tile {
  id: string;
  w: TileWidth;
  tall: boolean;
  hidden: boolean;
}

const STORAGE_VERSION = 1;

const widthSchema = z.union(
  WIDTHS.map((w) => z.literal(w)) as [z.ZodLiteral<4>, z.ZodLiteral<6>, z.ZodLiteral<8>, z.ZodLiteral<12>],
);

/**
 * What is kept in localStorage. Ids are kept as plain strings: a tile removed from the app is dropped when read, and a
 * tile added later is missing here, so it is placed by its default position (see `resolveLayout`).
 */
const savedSchema = z.object({
  v: z.literal(STORAGE_VERSION),
  order: z.array(z.string()),
  hidden: z.array(z.string()),
  sizes: z.record(z.string(), z.object({ w: z.unknown(), tall: z.unknown() }).partial()),
});

export type SavedLayout = z.infer<typeof savedSchema>;

export function defaultLayout(defs: readonly TileDef[]): Tile[] {
  return defs.map((d) => ({ id: d.id, w: d.w, tall: d.tall ?? false, hidden: false }));
}

/** The saved order for known ids, with every id it doesn't know placed right after its default predecessor. */
function mergeOrder(defs: readonly TileDef[], saved: readonly string[]): string[] {
  const known = new Set(defs.map((d) => d.id));
  const order = [...new Set(saved.filter((id) => known.has(id)))];
  const placed = new Set(order);
  defs.forEach((d, i) => {
    if (placed.has(d.id)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const k = order.indexOf(defs[j]!.id);
      if (k !== -1) {
        at = k + 1;
        break;
      }
    }
    order.splice(at, 0, d.id);
    placed.add(d.id);
  });
  return order;
}

/**
 * Applies a saved layout to the tiles the page offers now. Anything unreadable falls back to the default, so a bad
 * or old entry never breaks the page.
 */
export function resolveLayout(defs: readonly TileDef[], raw: unknown): Tile[] {
  const parsed = savedSchema.safeParse(raw);
  if (!parsed.success) return defaultLayout(defs);
  const saved = parsed.data;
  const byId = new Map(defs.map((d) => [d.id, d]));
  const hidden = new Set(saved.hidden);
  return mergeOrder(defs, saved.order).map((id) => {
    const d = byId.get(id)!;
    const s = saved.sizes[id];
    const w = widthSchema.safeParse(s?.w);
    return {
      id,
      w: w.success ? w.data : d.w,
      tall: typeof s?.tall === 'boolean' ? s.tall : (d.tall ?? false),
      hidden: hidden.has(id),
    };
  });
}

export function serializeLayout(tiles: readonly Tile[]): SavedLayout {
  return {
    v: STORAGE_VERSION,
    order: tiles.map((t) => t.id),
    hidden: tiles.filter((t) => t.hidden).map((t) => t.id),
    sizes: Object.fromEntries(tiles.map((t) => [t.id, { w: t.w, tall: t.tall }])),
  };
}

/** Moves `id` to where `targetId` is now (the target shifts one place toward where `id` came from). */
export function moveTile(tiles: readonly Tile[], id: string, targetId: string): Tile[] {
  const from = tiles.findIndex((t) => t.id === id);
  const to = tiles.findIndex((t) => t.id === targetId);
  if (from === -1 || to === -1 || from === to) return [...tiles];
  const next = [...tiles];
  const [tile] = next.splice(from, 1);
  next.splice(to, 0, tile!);
  return next;
}

/** Moves `id` past its nearest visible neighbour in `dir`, so a step never seems to do nothing. */
export function stepTile(tiles: readonly Tile[], id: string, dir: -1 | 1): Tile[] {
  const from = tiles.findIndex((t) => t.id === id);
  if (from === -1) return [...tiles];
  for (let i = from + dir; i >= 0 && i < tiles.length; i += dir) {
    if (!tiles[i]!.hidden) return moveTile(tiles, id, tiles[i]!.id);
  }
  return [...tiles];
}

export function updateTile(tiles: readonly Tile[], id: string, patch: Partial<Omit<Tile, 'id'>>): Tile[] {
  return tiles.map((t) => (t.id === id ? { ...t, ...patch } : t));
}
