import Decimal from 'decimal.js';
import type { DraftTx, RowOutcome, RowSummary } from './normalize';

/** What identifies a trade for duplicate checks; both stored transactions and drafts fit. */
export interface TradeIdentity {
  orderId: string;
  tradeDate: string;
  symbol: string;
  type: string;
  units: string;
  unitPrice: string;
}

const dec = (s: string): string => {
  try {
    return new Decimal(s).toFixed();
  } catch {
    return s;
  }
};

/** date + symbol + side + units + price, numbers as decimals so `10`, `10.0` and `1e1` are one. */
export const compositeKey = (t: TradeIdentity): string =>
  [t.tradeDate, t.symbol.toUpperCase(), t.type, dec(t.units), dec(t.unitPrice)].join('|');

export type SkipWhy = 'existing' | 'file';

export type Classified =
  | { kind: 'new'; rowNo: number; summary: RowSummary; tx: DraftTx }
  | { kind: 'duplicate'; rowNo: number; summary: RowSummary; why: SkipWhy }
  | { kind: 'invalid'; rowNo: number; summary: RowSummary; reasons: Extract<RowOutcome, { ok: false }>['reasons'] };

/** Orders seen, and for each composite key the order numbers of the trades that have it ('' = none printed). */
class Seen {
  private readonly orders = new Set<string>();
  private readonly composite = new Map<string, Set<string>>();
  add(t: TradeIdentity): void {
    const id = t.orderId.trim();
    if (id) this.orders.add(id);
    const k = compositeKey(t);
    this.composite.set(k, (this.composite.get(k) ?? new Set<string>()).add(id));
  }
  has(t: TradeIdentity): boolean {
    const id = t.orderId.trim();
    // Both sides have an order number: it decides. Otherwise the composite key does.
    if (id && this.orders.has(id)) return true;
    const ids = this.composite.get(compositeKey(t));
    if (!ids) return false;
    return id === '' || ids.has('');
  }
}

/**
 * Splits rows into new, duplicate and invalid. A duplicate of a stored trade or of an earlier row in the same file is
 * skipped; the first one in the file is the one kept.
 */
export function classifyRows(outcomes: readonly RowOutcome[], existing: readonly TradeIdentity[]): Classified[] {
  const stored = new Seen();
  for (const t of existing) stored.add(t);
  const file = new Seen();
  return outcomes.map((o): Classified => {
    if (!o.ok) return { kind: 'invalid', rowNo: o.rowNo, summary: o.summary, reasons: o.reasons };
    if (stored.has(o.tx)) return { kind: 'duplicate', rowNo: o.rowNo, summary: o.summary, why: 'existing' };
    if (file.has(o.tx)) return { kind: 'duplicate', rowNo: o.rowNo, summary: o.summary, why: 'file' };
    file.add(o.tx);
    return { kind: 'new', rowNo: o.rowNo, summary: o.summary, tx: o.tx };
  });
}

export interface Counts {
  fresh: number;
  duplicate: number;
  invalid: number;
}

export const countClassified = (rows: readonly Classified[]): Counts => ({
  fresh: rows.filter((r) => r.kind === 'new').length,
  duplicate: rows.filter((r) => r.kind === 'duplicate').length,
  invalid: rows.filter((r) => r.kind === 'invalid').length,
});
