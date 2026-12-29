import { answerId, parseAnswers, pinId, ratioKeyOf } from './corporateActions';
import { OPENS } from './lots';
import type { StockSplit } from './stockSplits';
import type { Transaction } from './types';

const daysBetween = (a: string, b: string): number =>
  (Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;

/** Marks a split the user took back, so it is not applied again from the same source. */
export const declinedId = (symbol: string, date: string): string => `DECLINED|${symbol}|${date}`;

/**
 * The answers to write for splits a data source (Massive) reports: every forward split of a stock the user bought
 * before the split day, saved like the user's own answer (stock, split day, ratio), with no questions asked. The
 * source is trusted over the app's own guesses. Left out: a split already answered, one the user took back, and one
 * a yes-answer of the user's own already covers (theirs wins, so nothing is counted twice). Reverse splits are not
 * here: they need the monthly statement's share count to be dated.
 */
export function trustedSplitIds(
  known: readonly StockSplit[],
  transactions: readonly Transaction[],
  ignored: readonly string[],
  /** Stocks only a statement shows, with the first statement day (they have no notes to buy them from). */
  statementOnly: ReadonlyMap<string, string> = new Map(),
): string[] {
  const have = new Set(ignored);
  const yes = parseAnswers(have).filter((a) => a.tag === 'ANSWER' && a.ratio);
  const ids = known.flatMap((sp) => {
    if (sp.source !== 'massive') return [];
    const held = transactions.some(
      (t) =>
        t.symbol === sp.symbol &&
        OPENS.has(t.type) &&
        !t.excludedReason &&
        t.market === 'OFFSHORE' &&
        !t.option &&
        t.tradeDate < sp.date,
    );
    // A reverse split of a stock no note trades is found from the statements, so a statement before it counts.
    const seen = statementOnly.get(sp.symbol);
    if (!held && !(sp.to < sp.from && seen !== undefined && seen < sp.date)) return [];
    // A reverse split cannot be answered without the statement's share count, but its day is known: pin it, and the
    // statement's own finding is dated by it (instead of the day that merely makes the count match).
    if (sp.to < sp.from) {
      const pin = pinId(sp.symbol, sp, sp.date);
      return have.has(pin) || have.has(declinedId(sp.symbol, sp.date)) ? [] : [pin];
    }
    if (sp.to === sp.from) return [];
    const id = answerId(sp.symbol, sp.date, ratioKeyOf(sp), sp.date);
    if (have.has(id) || have.has(declinedId(sp.symbol, sp.date))) return [];
    const near = (a: { splitDate?: string; sellDate: string; key: string }) => {
      const day = a.splitDate ?? a.sellDate;
      // Covers the day, or is the same ratio a few days off (the user typed their own date for the same split).
      return (
        (day <= sp.date && sp.date <= a.sellDate) ||
        (a.key === ratioKeyOf(sp) && Math.abs(daysBetween(day, sp.date)) <= 14)
      );
    };
    if (yes.some((a) => a.symbol === sp.symbol && near(a))) return [];
    return [id];
  });
  return [...new Set(ids)];
}
