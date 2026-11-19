import { describe, expect, it } from 'vitest';
import {
  defaultLayout,
  moveTile,
  resolveLayout,
  serializeLayout,
  stepTile,
  updateTile,
  type TileDef,
} from '@/features/layout/tileLayout';

const DEFS: TileDef[] = [
  { id: 'a', w: 12 },
  { id: 'b', w: 6 },
  { id: 'c', w: 6, tall: true },
  { id: 'd', w: 4 },
];
const ids = (tiles: { id: string }[]) => tiles.map((t) => t.id);

describe('resolveLayout', () => {
  it('falls back to the default for missing or corrupt data', () => {
    const def = defaultLayout(DEFS);
    for (const raw of [
      null,
      undefined,
      'x',
      42,
      {},
      { v: 2, order: [], hidden: [], sizes: {} },
      { v: 1, order: 'a' },
    ]) {
      expect(resolveLayout(DEFS, raw)).toEqual(def);
    }
  });

  it('round-trips a customised layout', () => {
    let tiles = defaultLayout(DEFS);
    tiles = moveTile(tiles, 'd', 'a');
    tiles = updateTile(tiles, 'b', { hidden: true, w: 8 });
    tiles = updateTile(tiles, 'c', { tall: false });
    const raw = JSON.parse(JSON.stringify(serializeLayout(tiles)));
    expect(resolveLayout(DEFS, raw)).toEqual(tiles);
  });

  it('places a tile added later after its default predecessor, visible, at its default size', () => {
    const saved = serializeLayout(defaultLayout(DEFS.filter((d) => d.id !== 'c')).reverse());
    const tiles = resolveLayout(DEFS, saved);
    expect(ids(tiles)).toEqual(['d', 'b', 'c', 'a']);
    expect(tiles.find((t) => t.id === 'c')).toEqual({ id: 'c', w: 6, tall: true, hidden: false });
  });

  it('puts a new first tile at the top', () => {
    const saved = serializeLayout(defaultLayout(DEFS.slice(1)));
    expect(ids(resolveLayout(DEFS, saved))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('drops tiles that no longer exist and ignores duplicate ids', () => {
    const saved = { v: 1, order: ['gone', 'b', 'b', 'a', 'c', 'd'], hidden: ['gone', 'a'], sizes: { gone: { w: 4 } } };
    const tiles = resolveLayout(DEFS, saved);
    expect(ids(tiles)).toEqual(['b', 'a', 'c', 'd']);
    expect(tiles.filter((t) => t.hidden).map((t) => t.id)).toEqual(['a']);
  });

  it('keeps the default size when a saved size is not allowed', () => {
    const saved = { v: 1, order: ['a', 'b', 'c', 'd'], hidden: [], sizes: { b: { w: 5, tall: 'yes' } } };
    expect(resolveLayout(DEFS, saved).find((t) => t.id === 'b')).toEqual({ id: 'b', w: 6, tall: false, hidden: false });
  });
});

describe('moving tiles', () => {
  it('moves a tile onto the target position in either direction', () => {
    const tiles = defaultLayout(DEFS);
    expect(ids(moveTile(tiles, 'a', 'c'))).toEqual(['b', 'c', 'a', 'd']);
    expect(ids(moveTile(tiles, 'd', 'b'))).toEqual(['a', 'd', 'b', 'c']);
    expect(ids(moveTile(tiles, 'a', 'zz'))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('steps past hidden tiles and stops at the ends', () => {
    const tiles = updateTile(defaultLayout(DEFS), 'b', { hidden: true });
    expect(ids(stepTile(tiles, 'a', 1))).toEqual(['b', 'c', 'a', 'd']);
    expect(ids(stepTile(tiles, 'a', -1))).toEqual(['a', 'b', 'c', 'd']);
    expect(ids(stepTile(tiles, 'd', 1))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('never mutates its input', () => {
    const tiles = defaultLayout(DEFS);
    const copy = structuredClone(tiles);
    moveTile(tiles, 'a', 'd');
    stepTile(tiles, 'a', 1);
    updateTile(tiles, 'a', { hidden: true });
    expect(tiles).toEqual(copy);
  });
});
