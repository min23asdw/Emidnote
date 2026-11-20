import type { DividendModel } from './wealthModel';

/**
 * The extra lines on the "net dividends" summary card, read from the dividend model the chart already uses: the
 * last months as small bars, their monthly average, the best month and the net per calendar year. Pure.
 */

export const RECENT_MONTHS = 12;
export const MAX_YEARS = 3;

export interface MonthNet {
  month: string;
  net: number;
}

export interface DividendDigest {
  /** The last RECENT_MONTHS months of the period, oldest first (months without a dividend are 0). */
  recent: MonthNet[];
  /** Net per calendar year, newest first, at most MAX_YEARS. */
  byYear: { year: string; net: number }[];
  /** Net over `recent` ÷ its length; null without dividends. */
  monthlyAvg: number | null;
  /** The month in `recent` with the most net; null when none is above zero. */
  best: MonthNet | null;
}

export function buildDividendDigest(d: Pick<DividendModel, 'months' | 'net'>): DividendDigest {
  const all = d.months.map((month, i) => ({ month, net: d.net[i] ?? 0 }));
  const recent = all.slice(-RECENT_MONTHS);

  const years = new Map<string, number>();
  for (const { month, net } of all) years.set(month.slice(0, 4), (years.get(month.slice(0, 4)) ?? 0) + net);
  const byYear = [...years]
    .map(([year, net]) => ({ year, net }))
    .sort((a, b) => b.year.localeCompare(a.year))
    .slice(0, MAX_YEARS);

  const total = recent.reduce((s, m) => s + m.net, 0);
  const best = recent.reduce<MonthNet | null>((a, m) => (m.net > (a?.net ?? 0) ? m : a), null);
  return {
    recent,
    byYear,
    monthlyAvg: recent.length ? total / recent.length : null,
    best,
  };
}
