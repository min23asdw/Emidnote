import type { RawItem, RawPage, StatementHolding, ValidationIssue } from '@/domain/types';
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

type ColRanges = { readonly [K in keyof typeof COLS]: readonly [number, number] };

const HEADER_LABELS: readonly (readonly [keyof typeof COLS, RegExp])[] = [
  ['shares', /^Shares$/],
  ['avgCost', /^Average Cost$/],
  ['price', /^Price$/],
  ['marketValue', /^Market Value$/],
];

/** Numbers are right-aligned and grow left, so a column starts a little left of its header's left edge. */
const COL_LEAD = 15;
/** Widest a column reaches right of its header's left edge (the real files' price column ends ≈ 50pt after it). */
const COL_SPAN = 50;
const MV_SPAN = 75;

/**
 * Column ranges from the header line, only when all four labels are found (exact item text, so "Total Return" is not
 * "Price"); otherwise the real files' constants are used. A column ends at the next label's start, capped at its span.
 */
function rangesFromHeader(head: readonly RawItem[]): ColRanges {
  const found = HEADER_LABELS.map(([key, re]) => ({ key, item: head.find((i) => re.test(i.str)) }));
  if (found.some((f) => !f.item)) return COLS;
  const others = head.filter((i) => /^Total Return$/.test(i.str));
  const xs = [...found.map((f) => f.item!.x), ...others.map((i) => i.x)].sort((a, b) => a - b);
  const out: Record<string, readonly [number, number]> = {};
  for (const f of found) {
    const x = f.item!.x;
    const next = xs.find((v) => v > x);
    const span = f.key === 'marketValue' ? MV_SPAN : COL_SPAN;
    out[f.key] = [x - COL_LEAD, Math.min(next !== undefined ? next - COL_LEAD : Infinity, x + span)];
  }
  return out as ColRanges;
}

export interface HoldingsRead {
  holdings: StatementHolding[];
  /** One WARN per row that looked like a holding but could not be read. */
  issues: ValidationIssue[];
}

/**
 * Holdings of the offshore statement pages (pass only those: December files open with a mutual-fund statement).
 * A page without the header reuses the last header's column ranges; a ticker row with unread shares / average cost is
 * reported, not dropped silently.
 */
export function readHoldingsWithIssues(pages: readonly RawPage[]): HoldingsRead {
  const holdings: StatementHolding[] = [];
  const issues: ValidationIssue[] = [];
  let cols: ColRanges = COLS;
  for (const page of pages) {
    const lines = groupLines(mergeSplitNumbers(page.items));
    const head = lines.find((l) => l.items.some((i) => i.str === 'Stock Name'));
    if (head) cols = rangesFromHeader(head.items);
    for (const line of head ? lines.filter((l) => l.y > head.y) : lines) {
      const first = line.items[0];
      if (!first || first.x > 40 || !TICKER.test(first.str)) continue;
      // A lone uppercase word (a currency code, a title) is not a holding: a holding row carries numbers.
      if (!line.items.some((i, idx) => idx > 0 && NUMBER.test(i.str))) continue;
      const pick = (col: readonly [number, number]) => line.items.find((i) => inCol(i, col))?.str;
      const shares = pick(cols.shares);
      const avgCost = pick(cols.avgCost);
      if (!shares || !avgCost) {
        issues.push({
          rule: 'P7',
          level: 'WARN',
          message: `holdings row ${first.str} on page ${page.page} skipped: shares or average cost not read`,
          details: { symbol: first.str, page: String(page.page) },
        });
        continue;
      }
      const price = pick(cols.price);
      const mv = pick(cols.marketValue);
      holdings.push({
        symbol: first.str,
        shares: num(shares),
        avgCostUSD: num(avgCost),
        ...(price ? { priceUSD: num(price) } : {}),
        ...(mv ? { marketValueUSD: num(mv) } : {}),
      });
    }
  }
  return { holdings, issues };
}

export function readHoldings(pages: readonly RawPage[]): StatementHolding[] {
  return readHoldingsWithIssues(pages).holdings;
}
