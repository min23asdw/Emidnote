import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type EmidDB } from '@/db/dexie';
import {
  assignColors,
  EMPTY_STORE,
  resolveColors,
  SECTOR_HUE,
  sectorColor,
  setSector,
  shade,
  type SectorKey,
  type TickerColorStore,
} from '@/features/colors/tickerColors';
import {
  COLORS_KEY,
  readColorStore,
  resetUserColors,
  sectorOverrides,
  setTickerSector,
  setUserColor,
  tickersOf,
} from '@/features/colors/colorStore';
import { tx } from './domain.helpers';

const HEX = /^#[0-9a-f]{6}$/;
const SECTORS = Object.keys(SECTOR_HUE) as (keyof typeof SECTOR_HUE)[];

/** Independent sRGB hex -> OKLab (Ottosson's published inverse matrices), as [L, chroma, hue degrees]. */
function lch(hex: string): [number, number, number] {
  const lin = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const [r, g, b] = lin;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(a, bb), ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360];
}
const hueGap = (a: number, b: number) => Math.min(Math.abs(a - b) % 360, 360 - (Math.abs(a - b) % 360));

describe('shade: what the colour actually is (checked with an independent OKLab conversion)', () => {
  // [k, expected lightness, hue shift] from the shade table in the spec of the palette
  it.each([
    [0, 0.6, 0],
    [1, 0.47, -10],
    [2, 0.73, 10],
    [3, 0.54, 18],
    [5, 0.41, 6],
    [6, 0.8, -6],
  ])('Technology shade %i has lightness %f and hue 255%+i', (k, l, dh) => {
    const [L, C, H] = lch(shade('Technology', k));
    expect(L).toBeCloseTo(l, 1);
    expect(Math.abs(L - l)).toBeLessThan(0.012);
    expect(C).toBeGreaterThan(0.02);
    expect(hueGap(H, 255 + dh)).toBeLessThan(4);
  });

  it('every sector has its own hue: base colours sit on SECTOR_HUE', () => {
    for (const s of SECTORS) expect(hueGap(lch(sectorColor(s))[2], SECTOR_HUE[s])).toBeLessThan(4);
  });

  it('sector hues are unique and at least 25 degrees apart around the wheel', () => {
    const hues = SECTORS.map((s) => SECTOR_HUE[s]).sort((a, b) => a - b);
    expect(new Set(hues).size).toBe(hues.length);
    for (let i = 0; i < hues.length; i++) {
      const next = hues[(i + 1) % hues.length]!;
      expect(hueGap(hues[i]!, next)).toBeGreaterThanOrEqual(25);
    }
  });

  it('after one lap of the 10 shades the hue drifts by 4 degrees and the colour is less saturated', () => {
    const first = lch(shade('Technology', 0));
    const second = lch(shade('Technology', 10));
    expect(Math.abs(second[0] - first[0])).toBeLessThan(0.012); // same lightness
    expect(second[1]).toBeLessThan(first[1]); // chroma 0.11 instead of 0.15
    expect(hueGap(second[2], 259)).toBeLessThan(4);
  });

  it('Unknown sector: muted (chroma <= 0.08), lightness 0.5 + (l - 0.41) * 0.6, hue k * 137.508 mod 360', () => {
    const k0 = lch(shade('Unknown', 0)); // table l = 0.6 -> L = 0.614
    expect(Math.abs(k0[0] - 0.614)).toBeLessThan(0.012);
    expect(k0[1]).toBeLessThanOrEqual(0.085);
    expect(hueGap(k0[2], 0)).toBeLessThan(6);
    const k1 = lch(shade('Unknown', 1)); // l = 0.47 -> L = 0.536, hue 137.508
    expect(Math.abs(k1[0] - 0.536)).toBeLessThan(0.012);
    expect(hueGap(k1[2], 137.508)).toBeLessThan(6);
    const k5 = lch(shade('Unknown', 5)); // l = 0.41 -> L = 0.5, hue 687.54 mod 360 = 327.54
    expect(Math.abs(k5[0] - 0.5)).toBeLessThan(0.012);
    expect(hueGap(k5[2], 327.54)).toBeLessThan(6);
  });

  it('the Unknown base colour in charts is the fixed grey #9aa1a9', () => {
    expect(sectorColor('Unknown')).toBe('#9aa1a9');
  });

  it('is deterministic and always a valid #rrggbb, even for large and zero k', () => {
    for (const s of [...SECTORS, 'Unknown' as const]) {
      for (const k of [0, 1, 9, 10, 11, 39, 40, 41, 99, 1000]) {
        const c = shade(s, k);
        expect(c).toMatch(HEX);
        expect(shade(s, k)).toBe(c);
      }
    }
  });

  it('gives 40 different colours per sector (4 laps of 10 shades)', () => {
    for (const s of [...SECTORS, 'Unknown' as const]) {
      expect(new Set(Array.from({ length: 40 }, (_, k) => shade(s, k))).size).toBe(40);
    }
  });

  it('no two sectors share a colour within the first 10 shades', () => {
    const all = SECTORS.flatMap((s) => Array.from({ length: 10 }, (_, k) => shade(s, k)));
    expect(new Set(all).size).toBe(all.length);
  });

  // BUG: from the 5th lap (k >= 40) chroma 0.15 - 4 * 0.04 is negative, so oklchToHex returns the same grey for every
  // k of one table slot (k = 40, 50, 60 ...): src/features/colors/tickerColors.ts:51 and :133.
  it.fails('stays distinct past 40 tickers in one sector', () => {
    expect(shade('Technology', 40)).not.toBe(shade('Technology', 50));
  });
});

describe('assignColors edge cases', () => {
  const t = (symbol: string, sector: SectorKey) => ({ symbol, sector });
  const freeze = <T>(o: T): T => {
    JSON.stringify(o); // touch
    return Object.freeze(o);
  };

  it('nothing to assign returns the very same store', () => {
    expect(assignColors(EMPTY_STORE, [])).toBe(EMPTY_STORE);
  });

  it('numbers shades per sector independently, in symbol order, with exact colours', () => {
    const s = assignColors(EMPTY_STORE, [t('MSFT', 'Technology'), t('XOM', 'Energy'), t('AAPL', 'Technology')]);
    expect(s.auto).toEqual({
      AAPL: { color: shade('Technology', 0), sector: 'Technology', k: 0 },
      MSFT: { color: shade('Technology', 1), sector: 'Technology', k: 1 },
      XOM: { color: shade('Energy', 0), sector: 'Energy', k: 0 },
    });
    expect(s.rev).toBe(0);
    expect(s.user).toEqual({});
  });

  it('continues after the highest used k of a sector, even when there are gaps', () => {
    const base: TickerColorStore = {
      ...EMPTY_STORE,
      auto: {
        A: { color: '#000001', sector: 'Energy', k: 0 },
        B: { color: '#000002', sector: 'Energy', k: 5 },
      },
    };
    const s = assignColors(base, [t('C', 'Energy'), t('D', 'Energy'), t('E', 'Technology')]);
    expect(s.auto.C).toMatchObject({ k: 6 });
    expect(s.auto.D).toMatchObject({ k: 7 });
    expect(s.auto.E).toMatchObject({ k: 0 });
    expect(s.auto.A).toEqual(base.auto.A);
    expect(s.auto.B).toEqual(base.auto.B);
  });

  it('a symbol listed twice is assigned once', () => {
    const s = assignColors(EMPTY_STORE, [t('A', 'Fund'), t('A', 'Fund'), t('B', 'Fund')]);
    expect(Object.keys(s.auto)).toEqual(['A', 'B']);
    expect(s.auto.B!.k).toBe(1);
  });

  it('the Unknown sector is numbered on its own', () => {
    const s = assignColors(EMPTY_STORE, [t('A', 'Unknown'), t('B', 'Unknown'), t('C', 'Fund')]);
    expect([s.auto.A!.k, s.auto.B!.k, s.auto.C!.k]).toEqual([0, 1, 0]);
    expect(s.auto.A!.color).toBe(shade('Unknown', 0));
  });

  it("the user's sector for a ticker beats the table's, and counts toward that sector's shades", () => {
    const s = assignColors({ ...EMPTY_STORE, sectors: { Z: 'Energy' } }, [t('A', 'Energy'), t('Z', 'Technology')]);
    expect(s.auto.A).toMatchObject({ sector: 'Energy', k: 0 });
    expect(s.auto.Z).toMatchObject({ sector: 'Energy', k: 1 });
  });

  it('keeps tickers that are no longer listed, user colours and the revision; never mutates its input', () => {
    const base: TickerColorStore = freeze({
      auto: freeze({ OLD: { color: '#111111', sector: 'Fund' as const, k: 0 } }),
      user: freeze({ OLD: '#222222' }),
      sectors: freeze({}),
      rev: 7,
    });
    const s = assignColors(base, [t('NEW', 'Fund')]);
    expect(s.auto.OLD).toEqual({ color: '#111111', sector: 'Fund', k: 0 });
    expect(s.auto.NEW!.k).toBe(1);
    expect(s.user).toEqual({ OLD: '#222222' });
    expect(s.rev).toBe(7);
    expect(Object.keys(base.auto)).toEqual(['OLD']);
  });
});

describe('setSector edge cases', () => {
  it('a ticker that has no colour yet gets one in the chosen sector (k = 0 if the sector is empty)', () => {
    const s = setSector(EMPTY_STORE, 'NEW', 'Energy');
    expect(s).toEqual({
      auto: { NEW: { color: shade('Energy', 0), sector: 'Energy', k: 0 } },
      user: {},
      sectors: { NEW: 'Energy' },
      rev: 1,
    });
  });

  it('takes max(k) + 1 of the target sector, not the count, and leaves the old sector slot unused', () => {
    const base: TickerColorStore = {
      ...EMPTY_STORE,
      auto: {
        A: { color: '#000001', sector: 'Energy', k: 0 },
        B: { color: '#000002', sector: 'Energy', k: 4 },
        MOVE: { color: '#000003', sector: 'Fund', k: 0 },
      },
    };
    const s = setSector(base, 'MOVE', 'Energy');
    expect(s.auto.MOVE).toEqual({ color: shade('Energy', 5), sector: 'Energy', k: 5 });
    expect(s.auto.A).toEqual(base.auto.A);
    // the next Fund ticker is not affected by MOVE having left it
    expect(assignColors(s, [{ symbol: 'F2', sector: 'Fund' }]).auto.F2!.k).toBe(0);
  });

  it('works for Unknown, keeps user colours and other sectors, bumps rev once and does not mutate', () => {
    const base: TickerColorStore = Object.freeze({
      auto: Object.freeze({ A: { color: '#000001', sector: 'Fund' as const, k: 0 } }),
      user: Object.freeze({ A: '#abcdef' }),
      sectors: Object.freeze({ Q: 'Energy' as SectorKey }),
      rev: 2,
    });
    const s = setSector(base, 'A', 'Unknown');
    expect(s.rev).toBe(3);
    expect(s.user).toEqual({ A: '#abcdef' });
    expect(s.sectors).toEqual({ Q: 'Energy', A: 'Unknown' });
    expect(s.auto.A).toEqual({ color: shade('Unknown', 0), sector: 'Unknown', k: 0 });
    expect(base.auto.A!.sector).toBe('Fund');
  });
});

describe('resolveColors and sectorOverrides', () => {
  it('an empty store resolves to nothing', () => {
    expect(resolveColors(EMPTY_STORE)).toEqual({});
    expect(sectorOverrides(EMPTY_STORE)).toEqual({});
  });

  it('user colours for tickers without an automatic colour are still returned; auto colours are not altered', () => {
    const store: TickerColorStore = {
      ...EMPTY_STORE,
      auto: { A: { color: '#111111', sector: 'Fund', k: 0 }, B: { color: '#222222', sector: 'Fund', k: 1 } },
      user: { B: '#ff0000', C: '#00ff00' },
    };
    expect(resolveColors(store)).toEqual({ A: '#111111', B: '#ff0000', C: '#00ff00' });
    expect(store.auto.B!.color).toBe('#222222');
  });

  it("sector overrides: the user's sector wins over the assigned one; both are listed", () => {
    const store: TickerColorStore = {
      ...EMPTY_STORE,
      auto: { A: { color: '#111111', sector: 'Fund', k: 0 }, B: { color: '#222222', sector: 'Fund', k: 1 } },
      sectors: { B: 'Energy', C: 'Technology' },
    };
    expect(sectorOverrides(store)).toEqual({ A: 'Fund', B: 'Energy', C: 'Technology' });
  });
});

describe('tickersOf', () => {
  const buy = (symbol: string, extra: Partial<Parameters<typeof tx>[0]> = {}) =>
    tx({ date: '2025-01-01', type: 'BUY', symbol, units: '1', gross: ['10.00', '340.00'], ...extra });

  it('a ticker whose first row is excluded still counts through a later counted row', () => {
    expect(tickersOf([buy('NVDA', { excluded: true }), buy('NVDA')])).toEqual([
      { symbol: 'NVDA', sector: 'Technology' },
    ]);
  });

  it('lists each symbol once, in order of first appearance; unknown symbols are Unknown; empty input is empty', () => {
    expect(tickersOf([buy('ZZZZ'), buy('KO'), buy('ZZZZ')])).toEqual([
      { symbol: 'ZZZZ', sector: 'Unknown' },
      { symbol: 'KO', sector: 'ConsumerStaples' },
    ]);
    expect(tickersOf([])).toEqual([]);
  });

  it('only excluded rows give no ticker', () => {
    expect(tickersOf([buy('KO', { excluded: true })])).toEqual([]);
  });
});

describe('stored colours: validation and persistence edge cases', () => {
  let db: EmidDB;
  let n = 0;
  beforeEach(() => {
    db = openDb(`colors-edge-${n++}`);
  });
  afterEach(async () => {
    await db.delete();
  });

  it('a missing key reads as the empty store', async () => {
    expect(await readColorStore(db)).toEqual(EMPTY_STORE);
  });

  it.each([null, 5, 'x', true])('a stored %j reads as the empty store', async (value) => {
    await db.kv.put({ key: COLORS_KEY, value });
    expect(await readColorStore(db)).toEqual(EMPTY_STORE);
  });

  it('filters stored user colours: 6-digit hex of either case passes, others are dropped', async () => {
    await db.kv.put({
      key: COLORS_KEY,
      value: {
        user: { ok: '#ABCDEF', short: '#abc', long: '#1234567', nohash: '123456', num: 123456, nul: null, ws: ' #123456' },
      },
    });
    expect((await readColorStore(db)).user).toEqual({ ok: '#ABCDEF' });
  });

  it('filters stored sectors to known ones only (including prototype names) and fixes a bad rev / auto', async () => {
    await db.kv.put({
      key: COLORS_KEY,
      value: {
        auto: 'bad',
        sectors: { a: 'Energy', b: 'Unknown', c: 'toString', d: 'Nope', e: 5 },
        rev: '3',
      },
    });
    expect(await readColorStore(db)).toEqual({
      auto: {},
      user: {},
      sectors: { a: 'Energy', b: 'Unknown' },
      rev: 0,
    });
  });

  it('setUserColor refuses bad colours without touching the store or the revision', async () => {
    await setUserColor(db, 'KO', '#123456');
    for (const bad of ['red', '#12345', '#1234567', '123456', '#gggggg', '']) {
      await expect(setUserColor(db, 'KO', bad)).rejects.toThrow('not a #rrggbb colour');
    }
    const s = await readColorStore(db);
    expect(s.user).toEqual({ KO: '#123456' });
    expect(s.rev).toBe(1);
  });

  it('setUserColor replaces the previous colour of that ticker and keeps the others; null removes only that one', async () => {
    await setUserColor(db, 'A', '#111111');
    await setUserColor(db, 'B', '#222222');
    await setUserColor(db, 'A', '#AAAAAA');
    expect((await readColorStore(db)).user).toEqual({ A: '#AAAAAA', B: '#222222' });
    await setUserColor(db, 'A', null);
    const s = await readColorStore(db);
    expect(s.user).toEqual({ B: '#222222' });
    expect(s.rev).toBe(4);
  });

  it('setTickerSector stores the sector, bumps rev, and refuses unknown or prototype names without writing', async () => {
    await setTickerSector(db, 'Q', 'Energy');
    let s = await readColorStore(db);
    expect(s.sectors).toEqual({ Q: 'Energy' });
    expect(s.auto.Q).toMatchObject({ sector: 'Energy', k: 0 });
    expect(s.rev).toBe(1);
    for (const bad of ['Nope', 'constructor', '', 'energy']) {
      await expect(setTickerSector(db, 'Q', bad as never)).rejects.toThrow('unknown sector');
    }
    s = await readColorStore(db);
    expect(s.rev).toBe(1);
    // setting the same sector again is a no-op (no revision)
    await setTickerSector(db, 'Q', 'Energy');
    expect((await readColorStore(db)).rev).toBe(1);
  });

  it('resetUserColors keeps automatic colours and sectors, clears user colours, and bumps rev even when empty', async () => {
    await setTickerSector(db, 'Q', 'Fund');
    await setUserColor(db, 'Q', '#123456');
    await resetUserColors(db);
    let s = await readColorStore(db);
    expect(s.user).toEqual({});
    expect(s.sectors).toEqual({ Q: 'Fund' });
    expect(s.auto.Q).toBeDefined();
    expect(s.rev).toBe(3);
    await resetUserColors(db);
    s = await readColorStore(db);
    expect(s.rev).toBe(4);
  });
});
