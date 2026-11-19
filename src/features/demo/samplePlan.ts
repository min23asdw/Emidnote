import Decimal from 'decimal.js';
import type { ISODate } from '../../domain/types';
import { rng, SAMPLE_FX, samplePrice } from '../dashboard/samplePrices';

/**
 * The one fake portfolio behind "Try with sample data", the Experimental sample and the tour's demo notes: a
 * deterministic trade plan for an active Thai retail investor on a US-stock app (Aug 2024 - Nov 2026). Pure data and
 * arithmetic (no storage, no schema libraries), so the dashboard worker, the pages and the node script that builds the
 * demo PDFs all read the same plan. Prices come from `samplePrices`, so gains and drawdowns follow the rough real path.
 */

export interface DemoRow {
  orderId: string;
  settle: string;
  type: 'BUY' | 'SEL' | 'REW';
  symbol: string;
  mic: string;
  units: string;
  price: string;
}

export interface DemoNote {
  note: { inv: string; effective: string; issue: string; fx: string; asOf: string; discount?: boolean };
  rows: DemoRow[];
  /** A misprinted total, so the Review page has one item to decide. */
  misprint?: true;
}

export interface PlanNote extends DemoNote {
  /** Trade date. */
  date: ISODate;
  /** Issue and settlement date (the next weekday). */
  issueDate: ISODate;
}

export const SAMPLE_START: ISODate = '2024-08-26';
export const SAMPLE_END: ISODate = '2026-11-13';

/** Where each ticker is listed. */
export const SAMPLE_MIC: Readonly<Record<string, string>> = {
  VOO: 'ARCX',
  SCHD: 'ARCX',
  NVDA: 'XNAS',
  MSFT: 'XNAS',
  GOOGL: 'XNAS',
  AMZN: 'XNAS',
  AAPL: 'XNAS',
  PLTR: 'XNAS',
  META: 'XNAS',
  TSLA: 'XNAS',
  AVGO: 'XNAS',
  AMD: 'XNAS',
  NFLX: 'XNAS',
  COST: 'XNAS',
  QQQM: 'XNAS',
  TSM: 'XNYS',
  KO: 'XNYS',
  JPM: 'XNYS',
  LLY: 'XNYS',
  ORCL: 'XNYS',
  UNH: 'XNYS',
  GLD: 'ARCX',
};

/** Commission as the demo notes print it: 0.16% of the trade (none on reward shares). */
export const FEE_RATE = '0.0016';
/** The app's mark-up on the mid USD/THB rate. */
const FX_MARKUP = 0.0015;

/** Picks added to the watchlist over time, and how much the investor likes them (pick weight). */
const WATCHLIST: readonly { symbol: string; from: ISODate; weight: number }[] = [
  { symbol: 'NVDA', from: '2024-08-26', weight: 3 },
  { symbol: 'MSFT', from: '2024-08-26', weight: 3 },
  { symbol: 'GOOGL', from: '2024-08-26', weight: 2 },
  { symbol: 'AMZN', from: '2024-08-26', weight: 2 },
  { symbol: 'AAPL', from: '2024-08-26', weight: 2 },
  { symbol: 'KO', from: '2024-08-26', weight: 1.5 },
  { symbol: 'TSM', from: '2024-09-09', weight: 2.5 },
  { symbol: 'META', from: '2024-11-04', weight: 2 },
  { symbol: 'COST', from: '2024-12-02', weight: 1.5 },
  { symbol: 'PLTR', from: '2025-01-06', weight: 2.5 },
  { symbol: 'AVGO', from: '2025-01-20', weight: 2 },
  { symbol: 'UNH', from: '2025-01-27', weight: 1 },
  { symbol: 'TSLA', from: '2025-01-13', weight: 1.5 },
  { symbol: 'JPM', from: '2025-02-10', weight: 1.5 },
  { symbol: 'NFLX', from: '2025-02-24', weight: 1.5 },
  { symbol: 'AMD', from: '2025-04-07', weight: 2 },
  { symbol: 'LLY', from: '2025-05-12', weight: 1.5 },
  { symbol: 'ORCL', from: '2025-06-02', weight: 1.5 },
  { symbol: 'SCHD', from: '2025-07-07', weight: 1.5 },
  { symbol: 'GLD', from: '2025-09-08', weight: 1 },
];

/** Full exits: a first sale of 60% on the date, the rest a week or so later. Nothing is bought for two weeks before. */
const EXITS: readonly (readonly [string, ISODate])[] = [
  ['UNH', '2025-06-20'],
  ['TSLA', '2025-08-01'],
  ['NFLX', '2025-10-10'],
  ['AMD', '2025-11-14'],
  ['PLTR', '2026-01-16'],
  ['ORCL', '2026-02-20'],
  ['AAPL', '2026-04-24'],
  ['AMZN', '2026-05-15'],
];

/** Tickers that get an extra buy when they fall 12% below their 3-month high. */
const DIP_WATCH = new Set([
  'VOO',
  'QQQM',
  'NVDA',
  'MSFT',
  'GOOGL',
  'TSM',
  'AMZN',
  'META',
  'AVGO',
  'COST',
  'JPM',
  'AMD',
]);
/** Free reward shares from the app's campaigns: first session on or after each date. */
const REWARDS: readonly ISODate[] = [
  '2024-11-14',
  '2025-03-10',
  '2025-08-12',
  '2025-12-15',
  '2026-04-14',
  '2026-09-14',
];
const REWARD_FROM = ['AAPL', 'NVDA', 'MSFT', 'GOOGL', 'TSM', 'KO'];
/** The week of the one note whose total is misprinted (a single top-up buy). */
const MISPRINT_WEEK: ISODate = '2026-10-26';
const SKIP_WEEK = 0.2;
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const DAY = 86_400_000;
const iso = (t: number): ISODate => new Date(t).toISOString().slice(0, 10);
export const addDays = (d: ISODate, n: number): ISODate => iso(Date.parse(`${d}T00:00:00Z`) + n * DAY);
const dmy = (d: ISODate): string => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const longDate = (d: ISODate): string => `${d.slice(8, 10)} ${MONTHS[Number(d.slice(5, 7)) - 1]!} ${d.slice(0, 4)}`;
/** The next weekday after a trade date. */
function nextWeekday(d: ISODate): ISODate {
  let n = addDays(d, 1);
  while ([0, 6].includes(new Date(`${n}T00:00:00Z`).getUTCDay())) n = addDays(n, 1);
  return n;
}

/** The note's USD/THB rate (4 places). */
export const noteFx = (date: ISODate): string => (samplePrice(SAMPLE_FX, date) * (1 + FX_MARKUP)).toFixed(4);
/** The close as a note prints it. */
const priceOn = (symbol: string, date: ISODate): string => samplePrice(symbol, date).toFixed(2);

interface Lot {
  units: Decimal;
  costUSD: Decimal;
  first: ISODate;
  lastTrim: ISODate;
}

function recentHigh(symbol: string, date: ISODate): number {
  let high = 0;
  for (let k = 1; k <= 63; k += 3) high = Math.max(high, samplePrice(symbol, addDays(date, -k)));
  return high;
}

/** Weighted draw of `n` distinct entries. */
function draw<T extends { weight: number }>(pool: readonly T[], n: number, rand: () => number): T[] {
  const left = [...pool];
  const out: T[] = [];
  while (out.length < n && left.length) {
    const total = left.reduce((s, p) => s + p.weight, 0);
    let x = rand() * total;
    let i = 0;
    while (i < left.length - 1 && x >= left[i]!.weight) x -= left[i++]!.weight;
    out.push(left.splice(i, 1)[0]!);
  }
  return out;
}

const roundTo = (v: number, step: number): number => Math.round(v / step) * step;

function build(): PlanNote[] {
  const rand = rng(20240826);
  const notes: PlanNote[] = [];
  const held = new Map<string, Lot>();
  const lastBuy = new Map<string, ISODate>();
  const lastDip = new Map<string, ISODate>();
  const introduced = new Set<string>();
  const exitState = new Map<string, { stage: 1 | 2; at: ISODate }>();
  const exitDate = new Map(EXITS);
  const rewardDone = new Set<ISODate>();
  let lossCuts = 0;
  let seq = 0;
  // 8 digits: real Dime order IDs are 6 or 12, so a fake one can never equal a real one.
  let orderNo = 90_000_000;

  const retired = (s: string, date: ISODate): boolean => {
    const when = exitDate.get(s);
    return when !== undefined && date >= addDays(when, -14);
  };
  const gainOf = (s: string, date: ISODate): number | null => {
    const lot = held.get(s);
    if (!lot?.units.gt(0)) return null;
    return lot.units.mul(priceOn(s, date)).div(lot.costUSD).toNumber() - 1;
  };

  for (let monday = SAMPLE_START; monday <= SAMPLE_END; monday = addDays(monday, 7)) {
    const forced = monday === MISPRINT_WEEK;
    const skip = rand() < SKIP_WEEK && monday !== SAMPLE_START;
    const offset = Math.floor(rand() * 4);
    if (skip && !forced) continue;
    const date = addDays(monday, forced ? 2 : offset);
    if (date > SAMPLE_END) continue;
    const fx = Number(noteFx(date));
    const rows: DemoRow[] = [];
    const todays = new Set<string>();
    const issueDate = nextWeekday(date);

    const record = (type: DemoRow['type'], symbol: string, units: Decimal): void => {
      const price = priceOn(symbol, date);
      const gross = units.mul(price).toDecimalPlaces(2);
      const fee = type === 'REW' ? new Decimal(0) : gross.mul(FEE_RATE).toDecimalPlaces(2);
      const lot = held.get(symbol) ?? {
        units: new Decimal(0),
        costUSD: new Decimal(0),
        first: date,
        lastTrim: '',
      };
      if (type === 'SEL') {
        const left = lot.units.minus(units);
        const cost = lot.units.isZero() ? new Decimal(0) : lot.costUSD.mul(left).div(lot.units);
        held.set(symbol, { ...lot, units: left, costUSD: cost, lastTrim: date });
      } else {
        const first = lot.units.gt(0) ? lot.first : date;
        held.set(symbol, { ...lot, first, units: lot.units.plus(units), costUSD: lot.costUSD.plus(gross).plus(fee) });
        lastBuy.set(symbol, date);
      }
      todays.add(symbol);
      rows.push({
        orderId: String(++orderNo),
        settle: dmy(issueDate),
        type,
        symbol,
        mic: SAMPLE_MIC[symbol]!,
        units: units.toFixed(7),
        price,
      });
    };

    const buy = (symbol: string, thb: number): void => {
      const units = new Decimal(thb / fx / samplePrice(symbol, date)).toDecimalPlaces(7, Decimal.ROUND_DOWN);
      if (units.gt(0)) record('BUY', symbol, units);
    };

    const sell = (symbol: string, share: number | 'all'): void => {
      const lot = held.get(symbol);
      if (!lot?.units.gt(0)) return;
      const units = share === 'all' ? lot.units : lot.units.mul(share).toDecimalPlaces(7, Decimal.ROUND_DOWN);
      if (units.lte(0) || (share !== 'all' && units.mul(priceOn(symbol, date)).lt(25))) return;
      record('SEL', symbol, units);
    };

    if (forced) {
      buy('VOO', 3000);
    } else {
      // Scheduled exits first (they decide which tickers are off the table today).
      for (const [symbol, when] of EXITS) {
        const st = exitState.get(symbol);
        if (!st && date >= when) {
          if (held.get(symbol)?.units.gt(0)) {
            sell(symbol, 0.6);
            exitState.set(symbol, { stage: 1, at: date });
          } else exitState.set(symbol, { stage: 2, at: date });
        } else if (st?.stage === 1 && date >= addDays(st.at, 6)) {
          sell(symbol, 'all');
          exitState.set(symbol, { stage: 2, at: date });
        }
      }
      const inExit = (s: string): boolean => exitDate.has(s) && date >= (exitDate.get(s) as ISODate);

      // Profit-taking, loss cuts, routine trims (at most two a day besides the exits).
      let sold = 0;
      for (const [s, lot] of held) {
        if (sold >= 2 || todays.has(s) || inExit(s) || !lot.units.gt(0)) continue;
        const g = gainOf(s, date)!;
        const heldDays = (Date.parse(date) - Date.parse(lot.first)) / DAY;
        const sinceTrim = lot.lastTrim ? (Date.parse(date) - Date.parse(lot.lastTrim)) / DAY : 999;
        if (g >= 0.55 && heldDays >= 120 && sinceTrim >= 100) {
          sell(s, 0.25 + rand() * 0.1);
        } else if (g <= -0.2 && heldDays >= 45 && sinceTrim >= 90 && lossCuts < 5) {
          sell(s, 0.5);
          lossCuts++;
        } else if (g >= 0.1 && heldDays >= 60 && sinceTrim >= 30 && rand() < 0.09) {
          sell(s, 0.15 + rand() * 0.25);
        } else continue;
        if (todays.has(s)) sold++;
      }

      // The weekly auto-invest, then this week's picks.
      const wanted = new Map<string, number>();
      const scale = date >= '2026-01-01' ? 1.5 : date >= '2025-06-01' ? 1.2 : 1;
      if (rand() < 0.93) wanted.set('VOO', roundTo((2000 + rand() * 3000) * scale, 500));
      if (date >= '2024-10-07' && rand() < 0.5) wanted.set('QQQM', roundTo((1000 + rand() * 2500) * scale, 500));
      const open = WATCHLIST.filter((w) => w.from <= date && !retired(w.symbol, date));
      const fresh = open.filter((w) => !introduced.has(w.symbol));
      for (const w of fresh) {
        introduced.add(w.symbol);
        wanted.set(w.symbol, roundTo(3000 + rand() * 2000, 500));
      }
      const need = Math.max(0, 2 + Math.floor(rand() * 3) - fresh.length);
      const pool = open
        .filter((w) => !wanted.has(w.symbol))
        .map((w) => {
          const last = lastBuy.get(w.symbol);
          const recent = last !== undefined && last > addDays(date, -8);
          return { ...w, weight: w.weight * (recent ? 0.25 : 1) };
        });
      for (const w of draw(pool, need, rand)) wanted.set(w.symbol, roundTo(1000 + rand() * 3000, 500));
      // Buy the dip: 12% under the 3-month high, at most about once a month per ticker.
      for (const s of DIP_WATCH) {
        if (retired(s, date) || (s !== 'VOO' && s !== 'QQQM' && !held.has(s))) continue;
        if ((lastDip.get(s) ?? '') > addDays(date, -25)) continue;
        if (samplePrice(s, date) < recentHigh(s, date) * 0.88) {
          wanted.set(s, roundTo(5000 + rand() * 5000, 500));
          lastDip.set(s, date);
        }
      }
      for (const [s, thb] of wanted) if (!todays.has(s)) buy(s, thb);

      // Reward shares.
      const due = REWARDS.find((r) => r <= date && !rewardDone.has(r));
      if (due) {
        rewardDone.add(due);
        const s = REWARD_FROM.find((x) => held.get(x)?.units.gt(0) && !retired(x, date) && !todays.has(x));
        if (s) record('REW', s, new Decimal((1 + Math.floor(rand() * 8)) / 100));
      }
      // Buys first, then sales, as a note lists them by order.
      const rank = { BUY: 0, SEL: 1, REW: 2 } as const;
      rows.sort((a, b) => rank[a.type] - rank[b.type] || Number(a.orderId) - Number(b.orderId));
    }
    if (!rows.length) continue;

    seq++;
    notes.push({
      date,
      issueDate,
      note: {
        inv: `DIMEOS${issueDate.replaceAll('-', '')}${String(300 + seq).padStart(6, '0')}`,
        effective: dmy(date),
        issue: dmy(issueDate),
        fx: noteFx(date),
        asOf: longDate(date),
        // The fee discount line only appears on notes from this date.
        ...(date < '2025-01-27' ? { discount: false } : {}),
      },
      rows,
      ...(forced ? { misprint: true as const } : {}),
    });
  }
  return notes;
}

let cached: PlanNote[] | null = null;

/** The notes, oldest first (built once; the plan never depends on today's date). */
export function samplePlan(): readonly PlanNote[] {
  cached ??= build();
  return cached;
}
