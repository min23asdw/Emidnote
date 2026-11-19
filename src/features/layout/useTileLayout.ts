import { useCallback, useMemo, useState } from 'react';
import { readPref, writePref } from '@/lib/safeStorage';
import { defaultLayout, resolveLayout, serializeLayout, type Tile, type TileDef } from './tileLayout';

export interface TileLayout {
  tiles: Tile[];
  /** Applies a change and keeps it on this device (`persist: false` only shows it, e.g. while a tile is dragged). */
  update(change: (tiles: Tile[]) => Tile[], persist?: boolean): void;
  reset(): void;
}

/**
 * A page's tile order, sizes and hidden set, kept in localStorage under `storageKey`. Tiles the page adds later show
 * up in their default place; tiles it drops are forgotten (see `resolveLayout`).
 */
export function useTileLayout(storageKey: string, defs: readonly TileDef[]): TileLayout {
  const [saved, setSaved] = useState<unknown>(() => readPref<unknown>(storageKey, null));
  const tiles = useMemo(() => resolveLayout(defs, saved), [defs, saved]);

  const update = useCallback(
    (change: (tiles: Tile[]) => Tile[], persist = true) => {
      const next = serializeLayout(change(tiles));
      if (persist) writePref(storageKey, next);
      setSaved(next);
    },
    [tiles, storageKey],
  );

  const reset = useCallback(() => {
    const next = serializeLayout(defaultLayout(defs));
    writePref(storageKey, next);
    setSaved(next);
  }, [defs, storageKey]);

  return { tiles, update, reset };
}
