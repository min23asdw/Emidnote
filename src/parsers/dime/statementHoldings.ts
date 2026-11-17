import type { RawItem, RawPage, StatementHolding } from '@/domain/types';
import { groupLines } from '../geometry';
import { mergeSplitNumbers } from '../normalize';
import { stripGrouping as num } from '../numbers';

/**
 * M9 (spec §4.8, task 12b): the parts of the offshore monthly statement used to cross-check the ledger.
 *
 * Page 1: "มูลค่าเงินลงทุนรวม / Total Balance" prints as two items ("11,698" + ".75 USD") and "ยอดเงินคงเหลือในบัญชี /
 * Cash Balance" has its USD amount on the next line, in the label's column.
 *
 * Holdings (pages 3–6 of the offshore statement): a row is the ticker at the left edge followed by
 * Allocation % · Shares · Average Cost · Price · Total Return % · Total Return · Market Value, and the company name on
 * the line below. Column x ranges are the real files' (left edges, right-aligned numbers); "รวม" closes the table.
 */

const MONEY_USD = /^([\d,]+\.\d+)\s*USD$/;
const NUMBER = /^[\d,]+(\.\d+)?$/;
const TICKER = /^[A-Z][A-Z0-9.]{0,9}$/;

const COLS = {
  shares: [165, 245],
  avgCost: [245, 320],
  price: [320, 385],
  marketValue: [515, 600],
} as const;

export function readCashAndTotal(page: RawPage): { cashUSD?: string; totalUSD?: string } {
  const items = mergeSplitNumbers(page.items);
  const out: { cashUSD?: string; totalUSD?: string } = {};
  const cashLabel = items.find((i) => /Cash Balance/.test(i.str));
  if (cashLabel) {
    const value = items
      .filter((i) => i.y > cashLabel.y && i.y <= cashLabel.y + 25 && Math.abs(i.x - cashLabel.x) < 25)
      .map((i) => MONEY_USD.exec(i.str))
      .find((m) => m);
    if (value) out.cashUSD = num(value[1]!);
  }
  const totalLabel = items.find((i) => /Total Balance/.test(i.str));
  if (totalLabel) {
    const value = items
      .filter((i) => i.y > totalLabel.y && i.y <= totalLabel.y + 30 && i.x < totalLabel.x + 150)
      .map((i) => MONEY_USD.exec(i.str))
      .find((m) => m);
    if (value) out.totalUSD = num(value[1]!);
  }
  return out;
}

const inCol = (i: RawItem, [lo, hi]: readonly [number, number]) => i.x >= lo && i.x < hi && NUMBER.test(i.str);

/** Holdings of the offshore statement pages (pass only those: December files open with a mutual-fund statement). */
export function readHoldings(pages: readonly RawPage[]): StatementHolding[] {
  const out: StatementHolding[] = [];
  for (const page of pages) {
    const lines = groupLines(mergeSplitNumbers(page.items));
    const head = lines.find((l) => l.items.some((i) => i.str === 'Stock Name'));
    if (!head) continue;
    for (const line of lines.filter((l) => l.y > head.y)) {
      const first = line.items[0];
      if (!first || first.x > 40 || !TICKER.test(first.str)) continue;
      const pick = (col: readonly [number, number]) => line.items.find((i) => inCol(i, col))?.str;
      const shares = pick(COLS.shares);
      const avgCost = pick(COLS.avgCost);
      const price = pick(COLS.price);
      const mv = pick(COLS.marketValue);
      if (!shares || !avgCost) continue;
      out.push({
        symbol: first.str,
        shares: num(shares),
        avgCostUSD: num(avgCost),
        ...(price ? { priceUSD: num(price) } : {}),
        ...(mv ? { marketValueUSD: num(mv) } : {}),
      });
    }
  }
  return out;
}
