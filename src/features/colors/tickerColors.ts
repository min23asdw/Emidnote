import type { Sector } from '@/config/sectors';

/**
 * Stable ticker colours for every Dashboard chart. A ticker keeps its colour forever (stored in kv, so it survives
 * reloads and is part of backups); a new ticker gets the next free shade of its sector's hue, so the colours say
 * what kind of company it is. The user can override any colour in Settings.
 */

export type SectorKey = Sector | 'Unknown';

/** One hue per sector (OKLCH degrees), ~25–30° apart around the wheel. */
export const SECTOR_HUE: Record<Sector, number> = {
  Technology: 255,
  Fund: 225,
  Financials: 195,
  Materials: 165,
  ConsumerStaples: 140,
  Utilities: 115,
  Industrials: 90,
  Energy: 65,
  ConsumerDiscretionary: 35,
  HealthCare: 5,
  RealEstate: 335,
  Communication: 300,
};

/** Shades within a sector: lightness and a small hue shift, alternating so neighbours differ. */
const SHADES: readonly [l: number, dh: number][] = [
  [0.6, 0],
  [0.47, -10],
  [0.73, 10],
  [0.54, 18],
  [0.67, -18],
  [0.41, 6],
  [0.8, -6],
  [0.5, 26],
  [0.7, -26],
  [0.58, 34],
];

const GOLDEN = 137.508; // spreads hues for tickers whose sector is unknown

/** Colour number `k` of a sector (deterministic). Unknown sectors get muted, golden-angle hues. */
export function shade(sector: SectorKey, k: number): string {
  if (sector === 'Unknown') {
    const [l] = SHADES[k % SHADES.length]!;
    return oklchToHex(0.5 + (l - 0.41) * 0.6, 0.08, (k * GOLDEN) % 360);
  }
  const [l, dh] = SHADES[k % SHADES.length]!;
  const round = Math.floor(k / SHADES.length); // beyond 10 tickers in a sector: lower chroma, shifted hue
  return oklchToHex(l, 0.15 - round * 0.04, SECTOR_HUE[sector] + dh + round * 4);
}

/** The base colour of a sector (for the sector chart). */
export const sectorColor = (sector: SectorKey): string => (sector === 'Unknown' ? '#9aa1a9' : shade(sector, 0));

export interface AutoColor {
  color: string;
  sector: SectorKey;
  /** Position within the sector, so the next ticker of that sector gets the next shade. */
  k: number;
}

export interface TickerColorStore {
  auto: Record<string, AutoColor>;
  /** User overrides from Settings (hex). */
  user: Record<string, string>;
  /**
   * Sectors the user set for tickers the bundled table doesn't know (or got wrong). Kept on this device only:
   * the bundled table never learns a user's holdings.
   */
  sectors: Record<string, SectorKey>;
  /** Bumped on every user edit, so the Dashboard notices (auto assignments don't bump it). */
  rev: number;
}

export const EMPTY_STORE: TickerColorStore = { auto: {}, user: {}, sectors: {}, rev: 0 };

/**
 * Give every ticker in `tickers` a colour, keeping existing ones. Returns the new store, or the same object when
 * nothing was added (so the caller can skip writing it).
 */
export function assignColors(
  store: TickerColorStore,
  tickers: readonly { symbol: string; sector: SectorKey }[],
): TickerColorStore {
  const fresh = tickers
    .filter((t) => !store.auto[t.symbol])
    .map((t) => ({ ...t, sector: store.sectors[t.symbol] ?? t.sector }));
  if (fresh.length === 0) return store;
  const used = new Map<SectorKey, number>();
  for (const a of Object.values(store.auto)) used.set(a.sector, Math.max(used.get(a.sector) ?? 0, a.k + 1));
  const auto = { ...store.auto };
  // Sorted, so tickers first seen together always get the same colours.
  for (const t of [...new Map(fresh.map((x) => [x.symbol, x])).values()].sort((a, b) =>
    a.symbol.localeCompare(b.symbol),
  )) {
    const k = used.get(t.sector) ?? 0;
    used.set(t.sector, k + 1);
    auto[t.symbol] = { color: shade(t.sector, k), sector: t.sector, k };
  }
  return { ...store, auto };
}

/**
 * The user says which sector a ticker is in: it takes the next shade of that sector (an explicit choice is the
 * one time a ticker's automatic colour may change). A colour the user picked by hand stays.
 */
export function setSector(store: TickerColorStore, symbol: string, sector: SectorKey): TickerColorStore {
  const current = store.auto[symbol];
  if (current?.sector === sector) return store;
  const used = Object.values(store.auto).filter((a) => a.sector === sector);
  const k = used.length ? Math.max(...used.map((a) => a.k)) + 1 : 0;
  return {
    ...store,
    auto: { ...store.auto, [symbol]: { color: shade(sector, k), sector, k } },
    sectors: { ...store.sectors, [symbol]: sector },
    rev: store.rev + 1,
  };
}

/** The colours charts use: user overrides win. */
export function resolveColors(store: TickerColorStore): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [s, a] of Object.entries(store.auto)) out[s] = a.color;
  return { ...out, ...store.user };
}

// ---------- OKLCH → sRGB hex (ECharts only understands sRGB) ----------

function oklchToHex(l: number, c: number, hDeg: number): string {
  // Reduce chroma until the colour fits in sRGB, so every shade is displayable as is.
  for (let chroma = c; chroma >= 0; chroma -= 0.01) {
    const rgb = oklabToSrgb(l, chroma * Math.cos((hDeg * Math.PI) / 180), chroma * Math.sin((hDeg * Math.PI) / 180));
    if (rgb.every((v) => v >= -0.0005 && v <= 1.0005)) return toHex(rgb);
  }
  return toHex(oklabToSrgb(l, 0, 0));
}

function oklabToSrgb(L: number, a: number, b: number): [number, number, number] {
  const l_ = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
  return lin.map((x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)) as [number, number, number];
}

const toHex = (rgb: readonly number[]) =>
  `#${rgb
    .map((v) =>
      Math.round(Math.min(1, Math.max(0, v)) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
