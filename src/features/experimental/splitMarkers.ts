import { ratioLabel, isReverse, type StockSplit } from '@/domain/stockSplits';

export interface SplitMarker {
  id: string;
  symbol: string;
  /** The split's own day. */
  date: string;
  /** The Monday of the week that contains it: where a weekly axis draws the line. */
  week: string;
  /** Short label for the line, e.g. "SNDK 8:1". */
  text: string;
  reverse: boolean;
}

const addDays = (iso: string, n: number): string =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * The splits to draw on a weekly chart: those of the shown tickers that fall inside its weeks (the last week runs
 * through its Sunday), each placed on the week containing it. Display only; prices are not adjusted.
 */
export function splitMarkers(
  splits: readonly StockSplit[],
  symbols: readonly string[],
  weeks: readonly string[],
): SplitMarker[] {
  const first = weeks[0];
  const last = weeks.at(-1);
  if (!first || !last) return [];
  const end = addDays(last, 6);
  const shown = new Set(symbols);
  return splits
    .filter((s) => shown.has(s.symbol) && s.date >= first && s.date <= end)
    .map((s) => ({
      id: s.id,
      symbol: s.symbol,
      date: s.date,
      week: [...weeks].reverse().find((w) => w <= s.date) ?? first,
      text: `${s.symbol} ${ratioLabel(s)}`,
      reverse: isReverse(s),
    }));
}
