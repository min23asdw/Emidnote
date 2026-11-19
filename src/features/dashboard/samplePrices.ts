import type { ISODate } from '@/domain/types';

/**
 * Price paths for "Try with sample data": daily closes that follow the rough shape of the real market (month-end
 * closes rounded from memory, split-adjusted, 2023-2026) with seeded day-to-day wiggle between them. Close enough to
 * look like a real account (the April 2025 dip, the AI run-up, the baht's 2025 rally), never a quote to rely on.
 */

/** mulberry32: tiny seeded PRNG, so the sample looks the same on every visit. */
export function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** First month of the anchors below; one value per month-end from here. */
const FIRST_YEAR = 2023;

interface Path {
  /** Daily volatility of the ticker's own wiggle between month-ends. */
  vol: number;
  /** How much of the shared market move it follows (stocks move together on most days). */
  beta: number;
  /** Month-end closes, Jan 2023 onwards. */
  months: readonly number[];
}

// prettier-ignore
const PATHS: Readonly<Record<string, Path>> = {
  VOO: { vol: 0.003, beta: 1, months: [
    373, 364, 377, 382, 383, 408, 422, 415, 393, 385, 419, 437,
    444, 467, 481, 461, 484, 500, 506, 518, 527, 523, 553, 539,
    554, 547, 514, 510, 541, 568, 580, 591, 612, 627, 628, 629,
    637, 630, 605, 625, 640, 650, 655, 660, 668, 672, 675, 678,
  ] },
  QQQ: { vol: 0.004, beta: 1.25, months: [
    300, 294, 320, 323, 348, 369, 383, 377, 358, 350, 389, 409,
    423, 439, 444, 420, 450, 474, 470, 476, 488, 483, 509, 511,
    522, 508, 469, 475, 519, 551, 565, 570, 600, 629, 619, 614,
    622, 610, 580, 600, 620, 630, 638, 645, 652, 660, 665, 670,
  ] },
  GLD: { vol: 0.008, beta: 0.05, months: [
    179, 170, 183, 184, 183, 178, 182, 179, 171, 183, 189, 191,
    188, 189, 205, 210, 215, 215, 228, 231, 243, 252, 242, 242,
    258, 263, 288, 303, 303, 304, 302, 318, 355, 368, 385, 396,
    430, 465, 440, 420, 425, 430, 436, 441, 447, 452, 456, 460,
  ] },
  NVDA: { vol: 0.022, beta: 2.1, months: [
    19.5, 23.2, 27.8, 27.7, 37.8, 42.3, 46.7, 49.4, 43.5, 40.8, 46.8, 49.5,
    61.5, 79.1, 90.4, 86.4, 109.6, 123.5, 117.0, 119.4, 121.4, 132.8, 138.3, 134.3,
    120.1, 124.9, 108.4, 108.9, 135.1, 158.0, 177.9, 174.2, 186.6, 202.5, 177.0, 186.5,
    190, 182, 168, 178, 188, 195, 199, 204, 208, 212, 215, 218,
  ] },
  MSFT: { vol: 0.01, beta: 1.1, months: [
    248, 250, 288, 307, 328, 340, 336, 328, 316, 338, 378, 376,
    398, 414, 421, 389, 415, 447, 418, 417, 430, 406, 423, 421,
    415, 397, 375, 395, 460, 497, 533, 506, 518, 517, 492, 484,
    465, 402, 382, 392, 410, 420, 425, 430, 436, 440, 445, 448,
  ] },
  GOOGL: { vol: 0.013, beta: 1.2, months: [
    99, 90, 104, 107, 123, 120, 133, 136, 131, 125, 133, 140,
    140, 138, 151, 163, 172, 182, 171, 163, 166, 171, 169, 189,
    204, 170, 155, 159, 172, 176, 192, 212, 243, 281, 320, 313,
    330, 310, 290, 300, 310, 315, 320, 325, 330, 335, 338, 340,
  ] },
  TSM: { vol: 0.015, beta: 1.5, months: [
    93, 87, 93, 84, 99, 101, 99, 93, 87, 86, 97, 104,
    113, 129, 136, 137, 151, 174, 166, 170, 174, 191, 189, 197,
    209, 185, 166, 168, 201, 226, 241, 229, 279, 300, 290, 300,
    320, 330, 310, 320, 330, 335, 340, 345, 350, 352, 355, 358,
  ] },
  KO: { vol: 0.007, beta: 0.45, months: [
    61, 59, 62, 64, 60, 60, 62, 60, 56, 56, 58, 59,
    59.5, 60, 61, 62, 63, 64, 67, 72, 72, 65, 64, 62,
    63.5, 71, 71.6, 72.5, 72, 70.7, 68, 69, 66.3, 69, 72, 70,
    72, 75, 74, 73, 72, 71, 72, 73, 72, 71, 72, 73,
  ] },
  AMZN: { vol: 0.013, beta: 1.35, months: [
    103, 94, 103, 105, 120, 130, 134, 138, 127, 133, 146, 152,
    155, 176, 180, 175, 177, 193, 187, 179, 186, 186, 207, 219,
    237, 212, 190, 184, 205, 219, 234, 229, 219, 244, 233, 231,
    240, 210, 200, 205, 215, 220, 225, 228, 230, 232, 235, 238,
  ] },
  AAPL: { vol: 0.01, beta: 1.15, months: [
    144, 147, 165, 170, 177, 194, 196, 188, 171, 171, 190, 192,
    184, 181, 171, 170, 192, 211, 222, 229, 233, 226, 237, 250,
    236, 241, 222, 212, 201, 205, 207, 232, 255, 270, 278, 272,
    260, 265, 250, 255, 260, 265, 268, 270, 272, 274, 276, 278,
  ] },
  PLTR: { vol: 0.03, beta: 2.4, months: [
    7.8, 7.8, 8.5, 7.7, 14.7, 15.3, 19.6, 15.0, 16.0, 14.9, 20.0, 17.2,
    16.4, 24.9, 23.0, 20.6, 21.7, 25.3, 26.9, 31.6, 37.2, 41.5, 67.6, 75.6,
    82.5, 84.8, 84.4, 116.6, 131.8, 136.3, 158.4, 156.7, 182.4, 200.5, 168, 178,
    165, 140, 130, 135, 145, 150, 155, 158, 160, 162, 165, 168,
  ] },
  META: { vol: 0.016, beta: 1.4, months: [
    149, 175, 212, 240, 265, 287, 318, 296, 300, 301, 327, 354,
    390, 490, 486, 430, 467, 504, 475, 522, 572, 567, 574, 586,
    689, 668, 576, 549, 647, 738, 773, 738, 735, 648, 647, 660,
    716, 650, 600, 620, 650, 670, 680, 690, 700, 710, 715, 720,
  ] },
  TSLA: { vol: 0.03, beta: 2, months: [
    173, 205, 207, 164, 203, 262, 267, 258, 250, 200, 240, 248,
    187, 202, 176, 183, 178, 198, 232, 214, 262, 249, 346, 404,
    404, 293, 259, 282, 346, 318, 308, 333, 445, 456, 430, 450,
    420, 400, 370, 380, 390, 400, 410, 420, 425, 430, 435, 440,
  ] },
  AVGO: { vol: 0.02, beta: 1.7, months: [
    58, 59, 64, 63, 81, 87, 90, 92, 83, 84, 93, 112,
    118, 130, 133, 130, 133, 161, 160, 163, 173, 170, 162, 232,
    221, 199, 167, 192, 242, 276, 294, 297, 330, 370, 390, 350,
    340, 320, 300, 320, 340, 350, 360, 365, 370, 375, 380, 385,
  ] },
  AMD: { vol: 0.024, beta: 1.9, months: [
    75, 79, 98, 89, 118, 114, 114, 106, 103, 98, 118, 147,
    168, 192, 180, 158, 166, 162, 144, 148, 164, 144, 138, 121,
    115, 100, 103, 97, 111, 142, 176, 162, 162, 256, 220, 215,
    230, 210, 190, 200, 210, 220, 225, 230, 235, 240, 245, 250,
  ] },
  NFLX: { vol: 0.016, beta: 1.2, months: [
    35.4, 32.2, 34.5, 33, 39.5, 44, 43.9, 43.4, 37.8, 41.2, 47.4, 48.7,
    56.4, 60.3, 60.7, 55, 64.2, 67.5, 62.8, 70.1, 70.9, 75.6, 88.7, 89.1,
    97.7, 98.2, 93.3, 113.2, 120.7, 133.9, 115.9, 120.8, 119.9, 108.8, 110, 94,
    90, 85, 88, 92, 95, 98, 100, 102, 104, 106, 108, 110,
  ] },
  COST: { vol: 0.01, beta: 0.8, months: [
    511, 485, 497, 503, 512, 538, 561, 549, 565, 552, 593, 660,
    695, 744, 733, 723, 810, 850, 822, 892, 887, 874, 971, 916,
    980, 1046, 946, 994, 1040, 990, 940, 944, 915, 912, 920, 900,
    920, 940, 930, 950, 960, 970, 980, 990, 1000, 1005, 1010, 1015,
  ] },
  JPM: { vol: 0.011, beta: 0.9, months: [
    140, 143, 130, 138, 136, 145, 158, 146, 145, 139, 156, 170,
    174, 186, 200, 192, 203, 202, 213, 225, 211, 222, 250, 240,
    267, 245, 245, 245, 264, 290, 296, 302, 315, 311, 310, 320,
    315, 300, 290, 300, 305, 310, 315, 318, 320, 322, 325, 328,
  ] },
  LLY: { vol: 0.016, beta: 0.6, months: [
    344, 311, 343, 396, 429, 469, 455, 554, 537, 554, 591, 583,
    646, 754, 778, 781, 820, 905, 804, 960, 886, 830, 795, 772,
    825, 920, 826, 899, 738, 780, 740, 732, 763, 863, 1000, 1050,
    1040, 1000, 950, 980, 1000, 1010, 1020, 1030, 1040, 1050, 1055, 1060,
  ] },
  ORCL: { vol: 0.018, beta: 1.3, months: [
    88, 87, 93, 95, 106, 119, 117, 120, 106, 103, 116, 105,
    112, 112, 126, 114, 118, 141, 139, 141, 170, 168, 185, 167,
    170, 166, 140, 141, 166, 219, 253, 239, 281, 257, 200, 195,
    180, 170, 160, 165, 170, 175, 180, 185, 190, 195, 198, 200,
  ] },
  UNH: { vol: 0.014, beta: 0.5, months: [
    499, 476, 473, 492, 487, 481, 506, 477, 504, 536, 553, 527,
    512, 494, 495, 484, 495, 509, 576, 590, 585, 565, 610, 506,
    543, 475, 524, 411, 302, 312, 250, 310, 345, 341, 330, 325,
    330, 320, 300, 290, 295, 300, 305, 310, 312, 315, 318, 320,
  ] },
  SCHD: { vol: 0.007, beta: 0.75, months: [
    25.3, 24.6, 24.6, 24.4, 23.3, 24.4, 25.2, 24.6, 23.6, 22.3, 24.0, 25.5,
    25.7, 26.2, 27.1, 25.9, 26.3, 26.0, 27.6, 28.0, 28.4, 28.0, 29.1, 27.4,
    28.2, 28.6, 27.4, 26.0, 26.1, 26.5, 26.5, 27.8, 27.3, 26.6, 27.0, 27.2,
    27.5, 28.5, 28, 28, 28.2, 28.4, 28.5, 28.6, 28.7, 28.8, 28.9, 29,
  ] },
  /** THB per USD. */
  'USD/THB': { vol: 0.003, beta: -0.05, months: [
    32.9, 35.3, 34.2, 34.2, 34.7, 35.4, 34.2, 35.0, 36.4, 36.1, 34.9, 34.1,
    35.5, 35.9, 36.5, 37.0, 36.7, 36.7, 35.6, 34.0, 32.4, 33.8, 34.3, 34.1,
    33.7, 34.0, 34.0, 33.4, 32.8, 32.5, 32.7, 32.3, 32.4, 32.4, 32.4, 31.5,
    31.3, 31.6, 32.5, 32.4, 32.3, 32.6, 32.5, 32.4, 32.3, 32.5, 32.6, 32.6,
  ] },
};

export const SAMPLE_FX = 'USD/THB';
/** SPY follows VOO (both track the S&P 500) at its own price level. */
const SPY_PER_VOO = 1.088;
/** QQQM follows QQQ (the Nasdaq 100) at its own price level. */
const QQQM_PER_QQQ = 0.4105;

const DAY = 86_400_000;
const BASE = Date.UTC(FIRST_YEAR, 1, 0); // 31 Jan 2023, the first anchor
const dayIndex = (d: ISODate) => Math.round((Date.parse(`${d}T00:00:00Z`) - BASE) / DAY);
const monthEndIndex = (m: number) => dayIndex(new Date(Date.UTC(FIRST_YEAR, m + 1, 0)).toISOString().slice(0, 10));

const cache = new Map<string, Float64Array>();
/** Daily volatility of the shared market move (about the S&P 500's). */
const MARKET_VOL = 0.0085;
let market: Float64Array = new Float64Array(0);

/** The shared daily market move, one per calendar day from the first anchor. */
function marketSteps(days: number): Float64Array {
  if (market.length >= days) return market;
  const rand = rng(0x5eed);
  market = Float64Array.from({ length: days }, () => (rand() + rand() + rand() - 1.5) * 2 * MARKET_VOL);
  return market;
}

/**
 * One close per calendar day from the first anchor: log-linear between month-ends plus a random walk pinned to zero
 * at both ends of each month (a Brownian bridge), so the month-end closes are exactly the anchors. After the last
 * anchor the walk runs on freely, flat on average.
 */
function dailyPath(symbol: string, days: number): Float64Array {
  const hit = cache.get(symbol);
  if (hit && hit.length >= days) return hit;
  const p = PATHS[symbol];
  if (!p) throw new Error(`no sample price path for ${symbol}`);
  const rand = rng([...symbol].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261));
  const out = new Float64Array(Math.max(days, monthEndIndex(p.months.length - 1) + 1));
  const shared = marketSteps(out.length);
  // ≈ normal: the ticker's own move (sd ≈ vol) plus its share of the market's move that day
  const step = (i: number) => (rand() + rand() + rand() - 1.5) * 2 * p.vol + p.beta * shared[i]!;
  for (let m = 0; m + 1 < p.months.length; m++) {
    const a = monthEndIndex(m);
    const b = monthEndIndex(m + 1);
    const n = b - a;
    const walk = [0];
    for (let k = 1; k <= n; k++) walk.push(walk[k - 1]! + step(a + k));
    const la = Math.log(p.months[m]!);
    const lb = Math.log(p.months[m + 1]!);
    for (let k = 0; k <= n; k++) {
      const f = k / n;
      out[a + k] = Math.exp(la + f * (lb - la) + walk[k]! - f * walk[n]!);
    }
  }
  for (let i = monthEndIndex(p.months.length - 1) + 1; i < out.length; i++) out[i] = out[i - 1]! * Math.exp(step(i));
  cache.set(symbol, out);
  return out;
}

export const hasSamplePath = (symbol: string): boolean => symbol in PATHS || symbol === 'SPY' || symbol === 'QQQM';

/** The sample's close on a day (USD, or THB per USD for USD/THB); days before 2023 use the first anchor. */
export function samplePrice(symbol: string, date: ISODate): number {
  if (symbol === 'SPY') return samplePrice('VOO', date) * SPY_PER_VOO;
  if (symbol === 'QQQM') return samplePrice('QQQ', date) * QQQM_PER_QQQ;
  const i = Math.max(0, dayIndex(date));
  return dailyPath(symbol, i + 1)[i]!;
}

const iso = (t: number): ISODate => new Date(t).toISOString().slice(0, 10);

/** Weekly closes keyed by Monday: each week's Friday close, or the close on `until` for the week still running. */
export function sampleWeekly(symbol: string, fromMonday: ISODate, until: ISODate): [ISODate, number][] {
  const out: [ISODate, number][] = [];
  for (let t = Date.parse(`${fromMonday}T00:00:00Z`); iso(t) <= until; t += 7 * DAY) {
    const friday = iso(t + 4 * DAY);
    out.push([iso(t), samplePrice(symbol, friday < until ? friday : until)]);
  }
  return out;
}
