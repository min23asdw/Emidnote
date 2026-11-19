import Decimal from 'decimal.js';
import type { ISODate, Transaction } from '@/domain/types';
import type { RealizedMatch, Split } from '@/domain/lots';
import type { DcaScore } from '@/domain/metrics';

/**
 * The trader's habits: the disposition effect (Odean 1998, "Are investors reluctant to realize their losses?") and a
 * profile card of the existing scores against reference ranges, with rule-based style tags.
 */

export interface DispositionModel {
  /** Realized gains / losses: sales (one per sale day + ticker, its FIFO lots netted) at a gain / at a loss. */
  rg: number;
  rl: number;
  /** Paper gains / losses: other tickers held on a sale day, priced at their last own trade (spec §5.3). */
  pg: number;
  pl: number;
  /** RG ÷ (RG + PG): the share of gains taken. */
  pgr: number | null;
  /** RL ÷ (RL + PL): the share of losses taken. */
  plr: number | null;
  /** Sale days counted. */
  days: number;
}

export interface DispositionInput {
  /** Every counted trade up to the period's end, after corporate actions (the ledger's input). */
  trades: readonly Transaction[];
  splits: readonly Split[];
  matches: readonly RealizedMatch[];
  from?: ISODate;
}

interface Book {
  units: Decimal;
  cost: Decimal;
  last: Decimal;
}

const share = (a: number, b: number) => (a + b > 0 ? a / (a + b) : null);

/** Net gain per sale (sale day + ticker), summing its FIFO lots, so a realized count matches the per-ticker paper count. */
function saleGains(matches: readonly RealizedMatch[]): Decimal[] {
  const bySale = new Map<string, Decimal>();
  for (const m of matches) {
    const key = `${m.sellDate}|${m.symbol}`;
    bySale.set(key, (bySale.get(key) ?? new Decimal(0)).plus(m.gainCcy));
  }
  return [...bySale.values()];
}

function applySplits(books: Map<string, Book>, splits: readonly Split[], before: ISODate, done: Set<Split>): void {
  for (const s of splits) {
    if (done.has(s) || s.date > before) continue;
    done.add(s);
    const b = books.get(s.symbol);
    if (b) books.set(s.symbol, { ...b, units: b.units.mul(s.ratio), last: b.last.div(s.ratio) });
  }
}

function applyTrade(books: Map<string, Book>, t: Transaction): void {
  const b = books.get(t.symbol) ?? { units: new Decimal(0), cost: new Decimal(0), last: new Decimal(0) };
  const price = new Decimal(t.effectivePrice || 0);
  if (t.type === 'BUY' || t.type === 'REW') {
    const cost = b.cost.plus(t.gross.ccy).plus(t.type === 'BUY' ? t.feeInclVat.ccy : 0);
    books.set(t.symbol, { units: b.units.plus(t.units), cost, last: price.gt(0) ? price : b.last });
  } else if (t.type === 'SEL' && b.units.gt(0)) {
    const sold = Decimal.min(b.units, t.units);
    books.set(t.symbol, {
      units: b.units.minus(sold),
      cost: b.cost.minus(b.cost.mul(sold).div(b.units)),
      last: price.gt(0) ? price : b.last,
    });
  }
}

/** Paper gains and losses on one sale day: tickers held at the day's start and not sold that day. */
function paperOn(books: ReadonlyMap<string, Book>, soldToday: ReadonlySet<string>): { pg: number; pl: number } {
  let pg = 0;
  let pl = 0;
  for (const [symbol, b] of books) {
    if (soldToday.has(symbol) || b.units.lte(0) || b.last.lte(0)) continue;
    const avg = b.cost.div(b.units);
    if (b.last.gt(avg)) pg++;
    else if (b.last.lt(avg)) pl++;
  }
  return { pg, pl };
}

export function buildDisposition(p: DispositionInput): DispositionModel {
  const matches = p.matches.filter((m) => !p.from || m.sellDate >= p.from);
  const sales = saleGains(matches);
  const rg = sales.filter((g) => g.gt(0)).length;
  const rl = sales.filter((g) => g.lt(0)).length;
  const soldBy = new Map<ISODate, Set<string>>();
  for (const m of matches) soldBy.set(m.sellDate, (soldBy.get(m.sellDate) ?? new Set()).add(m.symbol));
  const trades = [...p.trades].sort((a, b) => a.tradeDate.localeCompare(b.tradeDate) || a.id.localeCompare(b.id));
  const books = new Map<string, Book>();
  const done = new Set<Split>();
  let pg = 0;
  let pl = 0;
  let i = 0;
  for (const day of [...soldBy.keys()].sort()) {
    for (; i < trades.length && trades[i]!.tradeDate < day; i++) {
      applySplits(books, p.splits, trades[i]!.tradeDate, done);
      applyTrade(books, trades[i]!);
    }
    applySplits(books, p.splits, day, done);
    const paper = paperOn(books, soldBy.get(day)!);
    pg += paper.pg;
    pl += paper.pl;
  }
  return { rg, rl, pg, pl, pgr: share(rg, pg), plr: share(rl, pl), days: soldBy.size };
}

// ---------- profile ----------

export type ProfileKey = 'dca' | 'dbi' | 'turnover' | 'hold' | 'effN' | 'winRate' | 'disposition';

export interface ProfileScale {
  min: number;
  max: number;
  /** Below bands[0] reads "low", above bands[1] "high", between is typical. */
  bands: [number, number];
}

/** Reference ranges (rules of thumb, shown on the card; see the i18n info text). */
export const PROFILE_SCALES: Record<ProfileKey, ProfileScale> = {
  dca: { min: 0, max: 100, bands: [40, 70] },
  dbi: { min: 0, max: 100, bands: [30, 60] },
  turnover: { min: 0, max: 4, bands: [0.5, 2] },
  hold: { min: 0, max: 730, bands: [30, 365] },
  effN: { min: 0, max: 25, bands: [5, 15] },
  winRate: { min: 0, max: 1, bands: [0.4, 0.6] },
  disposition: { min: -0.5, max: 0.5, bands: [-0.05, 0.05] },
};

const ORDER: readonly ProfileKey[] = ['dca', 'dbi', 'turnover', 'hold', 'effN', 'winRate', 'disposition'];

export interface ProfileMetric extends ProfileScale {
  key: ProfileKey;
  value: number | null;
}

export type ProfileTag = `${ProfileKey}.${'low' | 'high'}`;

export interface ProfileModel {
  metrics: ProfileMetric[];
  tags: ProfileTag[];
}

export interface ProfileInput {
  dca: readonly DcaScore[];
  dbi: number | null;
  /** Turnover per year (null years are skipped). */
  turnover: readonly (number | null)[];
  holdDays: readonly number[];
  effectiveN: number | null;
  winRate: number | null;
  disposition: Pick<DispositionModel, 'pgr' | 'plr'>;
}

function median(xs: readonly number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

const meanOf = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

function values(p: ProfileInput): Record<ProfileKey, number | null> {
  const days = p.dca.reduce((s, d) => s + d.buyDays, 0);
  const { pgr, plr } = p.disposition;
  return {
    dca: days > 0 ? p.dca.reduce((s, d) => s + d.score * d.buyDays, 0) / days : null,
    dbi: p.dbi,
    turnover: meanOf(p.turnover.filter((v): v is number => v !== null)),
    hold: median(p.holdDays),
    effN: p.effectiveN,
    winRate: p.winRate,
    disposition: pgr !== null && plr !== null ? pgr - plr : null,
  };
}

export function buildProfile(p: ProfileInput): ProfileModel {
  const v = values(p);
  const metrics = ORDER.map((key) => ({ key, value: v[key], ...PROFILE_SCALES[key] }));
  const tags = metrics.flatMap((m): ProfileTag[] => {
    if (m.value === null) return [];
    if (m.value < m.bands[0]) return [`${m.key}.low`];
    if (m.value > m.bands[1]) return [`${m.key}.high`];
    return [];
  });
  return { metrics, tags };
}
