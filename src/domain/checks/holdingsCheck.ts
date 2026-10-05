import Decimal from 'decimal.js';
import type { DecStr, ISODate, StatementHolding, Transaction } from '../types';

/**
 * M9 cross-check 5 (spec task 12b): shares held at each month end, the monthly statement against the confirmation
 * notes. Units only, so a running sum per symbol is enough (no lots): openings (BUY, REW, EXC) add, closings (SEL,
 * EXP) take away, by trade date.
 *
 * On the owner's statements every difference was a corporate action the notes never mention: reverse splits (133 →
 * 1.33 shares), ticker changes (the same shares under a new symbol), a fund closed (shares gone, cash paid) and a
 * rights entitlement. So differences are explained, not just listed: a ratio that is a whole number (or its inverse)
 * is a split, a symbol that vanishes while another appears with the same (or split) count is a rename. Each finding
 * is reported once, from the first statement that shows it, and then applied to the running count, so later trades
 * in that stock are compared at the new share count.
 */

/** A split as whole numbers: `from` old shares became `to` new ones (60 → 1 is a 1-for-60 reverse split). */
export interface SplitRatio {
  from: number;
  to: number;
}

export type HoldingFinding =
  | { kind: 'SPLIT'; symbol: string; split: SplitRatio; before: DecStr; after: DecStr; from: ISODate; to: ISODate }
  | {
      kind: 'RENAME';
      from: ISODate;
      to: ISODate;
      oldSymbol: string;
      newSymbol: string;
      shares: DecStr;
      /** Set when the new symbol came with a split. */
      split?: SplitRatio;
    }
  | { kind: 'GONE'; symbol: string; shares: DecStr; from: ISODate; to: ISODate }
  | { kind: 'STATEMENT_ONLY'; symbol: string; shares: DecStr; from: ISODate; to: ISODate }
  | { kind: 'DIFFERENT'; symbol: string; statementShares: DecStr; ledgerShares: DecStr; from: ISODate; to: ISODate };

export interface HoldingsCheck {
  /** Month ends compared, with how many symbols agreed. */
  months: { asOf: ISODate; symbols: number; matched: number }[];
  findings: HoldingFinding[];
}

/** Notes print 7 decimals; differences up to this are rounding (DECISIONS M4 "rounding dust"). */
export const SHARES_TOLERANCE = new Decimal('0.000002');

const OPEN = new Set(['BUY', 'REW', 'EXC']);
const CLOSE = new Set(['SEL', 'EXP']);

const same = (a: Decimal, b: Decimal) => a.minus(b).abs().lte(SHARES_TOLERANCE);

/** n : 1 or 1 : n for a whole n ≥ 2, within the 7-decimal rounding of the printed shares. */
function splitRatio(statement: Decimal, ledger: Decimal): SplitRatio | null {
  if (statement.lte(0) || ledger.lte(0)) return null;
  const up = statement.div(ledger);
  const down = ledger.div(statement);
  for (const [x, make] of [
    [up, (n: number) => ({ from: 1, to: n })],
    [down, (n: number) => ({ from: n, to: 1 })],
  ] as const) {
    const n = x.toDecimalPlaces(0);
    if (n.gte(2) && x.minus(n).abs().div(n).lt(0.001)) return make(n.toNumber());
  }
  return null;
}

const factor = (r: SplitRatio) => new Decimal(r.to).div(r.from);

export function holdingsCheck(
  statements: readonly { asOf: ISODate; holdings?: readonly StatementHolding[] }[],
  transactions: readonly Transaction[],
): HoldingsCheck {
  const trades = transactions
    .filter((t) => !t.excludedReason && t.market === 'OFFSHORE' && (OPEN.has(t.type) || CLOSE.has(t.type)))
    .sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));
  const held = new Map<string, Decimal>();
  let next = 0;
  const months: HoldingsCheck['months'] = [];
  const findings: HoldingFinding[] = [];
  const seen = new Set<string>();
  let prevAsOf: ISODate | null = null;
  const report = (key: string, f: HoldingFinding) => {
    if (seen.has(key)) return;
    seen.add(key);
    findings.push(f);
  };

  for (const s of [...statements].filter((x) => x.holdings?.length).sort((a, b) => a.asOf.localeCompare(b.asOf))) {
    for (; next < trades.length && trades[next]!.tradeDate <= s.asOf; next++) {
      const t = trades[next]!;
      const units = new Decimal(t.units).mul(CLOSE.has(t.type) ? -1 : 1);
      held.set(t.symbol, (held.get(t.symbol) ?? new Decimal(0)).plus(units));
    }
    const printed = new Map(s.holdings!.map((h) => [h.symbol, new Decimal(h.shares)]));
    const ledger = new Map([...held].filter(([, v]) => v.abs().gt(SHARES_TOLERANCE)));
    const symbols = new Set([...printed.keys(), ...ledger.keys()]);
    const zero = new Decimal(0);
    const diff = [...symbols]
      .sort()
      .map((sym) => ({ sym, a: printed.get(sym) ?? zero, b: ledger.get(sym) ?? zero }))
      .filter((d) => d.a.minus(d.b).abs().gt(SHARES_TOLERANCE));
    months.push({ asOf: s.asOf, symbols: symbols.size, matched: symbols.size - diff.length });

    const window = { from: prevAsOf ?? s.asOf, to: s.asOf };
    const onlyStatement = diff.filter((d) => d.b.isZero());
    const onlyLedger = diff.filter((d) => d.a.isZero());
    const renamed = new Set<string>();
    // Equal share counts pair first; only then a rename that came with a split. Otherwise a closed fund of 6
    // shares could be paired with a new symbol of 3 (as a 2:1 split) before the real 3 → 3 rename.
    const pairs = [
      ...onlyLedger.flatMap((old) => onlyStatement.filter((n) => same(n.a, old.b)).map((n) => [old, n] as const)),
      ...onlyLedger.flatMap((old) => onlyStatement.filter((n) => splitRatio(n.a, old.b)).map((n) => [old, n] as const)),
    ];
    for (const [old, match] of pairs) {
      if (renamed.has(old.sym) || renamed.has(match.sym)) continue;
      renamed.add(match.sym).add(old.sym);
      const ratio = same(match.a, old.b) ? null : splitRatio(match.a, old.b);
      // From here on the shares live under the new symbol (and split), so later trades compare correctly.
      held.set(match.sym, ratio ? old.b.mul(factor(ratio)) : match.a);
      held.delete(old.sym);
      report(`R|${old.sym}|${match.sym}`, {
        kind: 'RENAME',
        ...window,
        oldSymbol: old.sym,
        newSymbol: match.sym,
        shares: match.a.toFixed(),
        ...(ratio ? { split: ratio } : {}),
      });
    }
    for (const d of diff) {
      if (renamed.has(d.sym)) continue;
      const ratio = splitRatio(d.a, d.b);
      if (ratio) {
        held.set(d.sym, d.a);
        report(`S|${d.sym}|${ratio.from}:${ratio.to}`, {
          kind: 'SPLIT',
          symbol: d.sym,
          split: ratio,
          before: d.b.toFixed(),
          after: d.a.toFixed(),
          ...window,
        });
      } else if (d.a.isZero()) report(`G|${d.sym}`, { kind: 'GONE', symbol: d.sym, shares: d.b.toFixed(), ...window });
      else if (d.b.isZero()) {
        report(`O|${d.sym}`, { kind: 'STATEMENT_ONLY', symbol: d.sym, shares: d.a.toFixed(), ...window });
      } else {
        report(`D|${d.sym}|${d.a.toFixed()}|${d.b.toFixed()}`, {
          kind: 'DIFFERENT',
          symbol: d.sym,
          statementShares: d.a.toFixed(),
          ledgerShares: d.b.toFixed(),
          ...window,
        });
      }
    }
    prevAsOf = s.asOf;
  }
  return { months, findings };
}
