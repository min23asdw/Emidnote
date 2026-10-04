import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type EmidDB } from '@/db/dexie';
import {
  assignColors,
  EMPTY_STORE,
  resolveColors,
  SECTOR_HUE,
  setSector,
  sectorColor,
  shade,
  type SectorKey,
} from '@/features/colors/tickerColors';
import {
  ensureColors,
  readColorStore,
  resetUserColors,
  sectorOverrides,
  setTickerSector,
  setUserColor,
  tickersOf,
} from '@/features/colors/colorStore';
import { buildDashboard } from '@/features/dashboard/model';
import { tx } from './domain.helpers';

const HEX = /^#[0-9a-f]{6}$/;

describe('sector-toned shades', () => {
  it('are valid, deterministic and distinct within and across sectors', () => {
    const all = [...(Object.keys(SECTOR_HUE) as SectorKey[]), 'Unknown' as const].flatMap((s) =>
      Array.from({ length: 12 }, (_, k) => shade(s, k)),
    );
    expect(all.every((c) => HEX.test(c))).toBe(true);
    expect(new Set(all).size).toBe(all.length);
    expect(shade('Technology', 3)).toBe(shade('Technology', 3));
    expect(sectorColor('Technology')).toBe(shade('Technology', 0));
    expect(sectorColor('Unknown')).toMatch(HEX);
  });

  it('a sector keeps its tone: technology shades are bluer than health-care ones', () => {
    const blue = (hex: string) => parseInt(hex.slice(5, 7), 16) - parseInt(hex.slice(1, 3), 16);
    expect(blue(shade('Technology', 0))).toBeGreaterThan(0);
    expect(blue(shade('HealthCare', 0))).toBeLessThan(0);
  });
});

describe('assigning colours', () => {
  const t = (symbol: string, sector: SectorKey) => ({ symbol, sector });

  it('gives each new ticker the next shade of its sector and never changes existing ones', () => {
    const a = assignColors(EMPTY_STORE, [t('NVDA', 'Technology'), t('AAPL', 'Technology'), t('KO', 'ConsumerStaples')]);
    expect(a.auto.AAPL).toMatchObject({ k: 0, sector: 'Technology' }); // sorted: AAPL before NVDA
    expect(a.auto.NVDA).toMatchObject({ k: 1 });
    expect(a.auto.KO).toMatchObject({ k: 0 });
    const b = assignColors(a, [t('MSFT', 'Technology'), t('NVDA', 'Technology')]);
    expect(b.auto.NVDA).toEqual(a.auto.NVDA);
    expect(b.auto.AAPL).toEqual(a.auto.AAPL);
    expect(b.auto.MSFT).toMatchObject({ k: 2, color: shade('Technology', 2) });
  });

  it('returns the same store when nothing is new (no write needed); input order does not matter', () => {
    const a = assignColors(EMPTY_STORE, [t('X', 'Unknown'), t('Y', 'Unknown')]);
    expect(assignColors(a, [t('Y', 'Unknown')])).toBe(a);
    expect(assignColors(EMPTY_STORE, [t('Y', 'Unknown'), t('X', 'Unknown')])).toEqual(a);
  });

  it("the user's sector: the ticker moves to that tone (next shade), others stay; a hand-picked colour stays", () => {
    const a = assignColors(EMPTY_STORE, [t('ZZZZ', 'Unknown'), t('NVDA', 'Technology'), t('YYYY', 'Unknown')]);
    const b = setSector({ ...a, user: { YYYY: '#010203' } }, 'ZZZZ', 'Technology');
    expect(b.auto.ZZZZ).toEqual({ color: shade('Technology', 1), sector: 'Technology', k: 1 });
    expect(b.auto.NVDA).toEqual(a.auto.NVDA);
    expect(b.sectors).toEqual({ ZZZZ: 'Technology' });
    expect(b.rev).toBe(a.rev + 1);
    expect(setSector(b, 'ZZZZ', 'Technology')).toBe(b); // no change, no revision
    expect(resolveColors(setSector(b, 'YYYY', 'Energy')).YYYY).toBe('#010203');
    // a later re-assignment keeps the user's sector for a ticker (e.g. after a restore)
    const fresh = assignColors({ ...EMPTY_STORE, sectors: { ZZZZ: 'Energy' } }, [t('ZZZZ', 'Unknown')]);
    expect(fresh.auto.ZZZZ!.sector).toBe('Energy');
  });

  it('user colours win', () => {
    const a = assignColors(EMPTY_STORE, [t('KO', 'ConsumerStaples')]);
    expect(resolveColors({ ...a, user: { KO: '#ff0000' } })).toEqual({ KO: '#ff0000' });
    expect(resolveColors(a).KO).toBe(a.auto.KO!.color);
  });
});

describe('stored colours (kv)', () => {
  let db: EmidDB;
  let n = 0;
  beforeEach(() => {
    db = openDb(`colors-${n++}`);
  });
  afterEach(async () => {
    await db.delete();
  });

  const buy = (symbol: string, extra: Partial<Parameters<typeof tx>[0]> = {}) =>
    tx({ date: '2025-01-01', type: 'BUY', symbol, units: '1', gross: ['10.00', '340.00'], ...extra });

  it('assigns once, persists, and keeps colours as new tickers arrive', async () => {
    const first = await ensureColors(db, [buy('NVDA'), buy('KO'), buy('ZZZZ')]);
    expect(Object.keys(first.auto).sort()).toEqual(['KO', 'NVDA', 'ZZZZ']);
    expect(first.auto.ZZZZ!.sector).toBe('Unknown');
    const again = await ensureColors(db, [buy('NVDA')]);
    expect(again).toEqual(first);
    const later = await ensureColors(db, [buy('AMD'), buy('NVDA')]);
    expect(later.auto.NVDA).toEqual(first.auto.NVDA);
    expect(later.auto.AMD!.sector).toBe('Technology');
    expect(later.rev).toBe(0); // automatic assignments don't count as edits
  });

  it('cancelled rows and option underlyings', () => {
    const opt = {
      ...buy('NVDA250822C00180000'),
      option: {
        underlying: 'NVDA',
        expiry: '2025-08-22',
        right: 'C' as const,
        strike: '180',
        occSymbol: 'NVDA250822C00180000',
      },
    };
    const list = tickersOf([buy('KO', { excluded: true }), opt]);
    expect(list).toEqual([{ symbol: 'NVDA250822C00180000', sector: 'Technology' }]);
  });

  it('user edits bump the revision; reset goes back to automatic; bad colours are refused', async () => {
    await ensureColors(db, [buy('KO')]);
    await setUserColor(db, 'KO', '#123456');
    let s = await readColorStore(db);
    expect(s.user.KO).toBe('#123456');
    expect(s.rev).toBe(1);
    await expect(setUserColor(db, 'KO', 'red')).rejects.toThrow();
    await setUserColor(db, 'KO', null);
    s = await readColorStore(db);
    expect(s.user).toEqual({});
    await setUserColor(db, 'KO', '#abcdef');
    await resetUserColors(db);
    s = await readColorStore(db);
    expect(s.user).toEqual({});
    expect(s.rev).toBe(4);
  });

  it("the user's sector is stored, refuses unknown sectors, and feeds the Dashboard's sector chart", async () => {
    const txs = [buy('ZZZZ'), buy('NVDA')];
    await ensureColors(db, txs);
    await setTickerSector(db, 'ZZZZ', 'Energy');
    await expect(setTickerSector(db, 'ZZZZ', 'toString' as never)).rejects.toThrow();
    const store = await readColorStore(db);
    expect(store.auto.ZZZZ!.sector).toBe('Energy');
    const m = buildDashboard(
      txs,
      [],
      { symbols: [], market: 'OFFSHORE', currency: 'THB' },
      '2026-01-01',
      undefined,
      sectorOverrides(store),
    );
    expect(m.sectors.map((x) => x.name).sort()).toEqual(['Energy', 'Technology']);
  });

  it('a malformed stored value is treated as empty', async () => {
    await db.kv.put({ key: 'tickerColors', value: 'nonsense' });
    expect(await readColorStore(db)).toEqual(EMPTY_STORE);
    await db.kv.put({ key: 'tickerColors', value: { user: { A: '#zzzzzz', B: '#00ff00' } } });
    expect((await readColorStore(db)).user).toEqual({ B: '#00ff00' });
  });
});
