import type { ISODate, Transaction } from '@/domain/types';
import type { DashboardModel } from './model';

/**
 * Insight cards (spec §6.2 #14): fixed rules filling text templates (i18n key + values). No AI, no network.
 * Each rule only fires when the data clearly supports it.
 */
export type Insight =
  | { key: 'busyMonth'; symbol: string; count: number; ratio: number; month: string }
  | { key: 'dipBuyer'; symbol: string; pct: number; buys: number }
  | { key: 'concentrated'; symbol: string; pct: number }
  | { key: 'streakRecord'; months: number }
  | { key: 'cheapestFx'; month: string; fx: number; avgFx: number }
  | { key: 'feeDrop'; recentPct: number; earlierPct: number };

const MAX = 4;

export function buildInsights(
  m: Omit<DashboardModel, 'insights' | 'colors'>,
  trades: readonly Transaction[],
  today: ISODate,
): Insight[] {
  const out: Insight[] = [];
  const buys = trades.filter((t) => t.type === 'BUY');

  // 1. A ticker bought far more often in the latest month than its usual month.
  const latest = buys
    .map((t) => t.tradeDate.slice(0, 7))
    .sort()
    .at(-1);
  if (latest) {
    const perSymbolMonth = new Map<string, Map<string, number>>();
    for (const t of buys) {
      const months = perSymbolMonth.get(t.symbol) ?? new Map<string, number>();
      months.set(t.tradeDate.slice(0, 7), (months.get(t.tradeDate.slice(0, 7)) ?? 0) + 1);
      perSymbolMonth.set(t.symbol, months);
    }
    let best: Extract<Insight, { key: 'busyMonth' }> | null = null;
    for (const [symbol, months] of perSymbolMonth) {
      const count = months.get(latest) ?? 0;
      const others = [...months].filter(([mo]) => mo !== latest).map(([, c]) => c);
      if (count < 3 || others.length < 2) continue;
      const ratio = count / (others.reduce((s, c) => s + c, 0) / others.length);
      if (ratio >= 1.5 && (!best || ratio > best.ratio))
        best = { key: 'busyMonth', symbol, count, ratio, month: latest };
    }
    if (best) out.push(best);
  }

  // 2. Mostly buys below one's own average cost.
  const dipper = m.dbi.tickers
    .filter((t) => t.buys >= 5 && t.dipVsAvg !== null && t.dipVsAvg >= 0.6)
    .sort((a, b) => b.dipVsAvg! - a.dipVsAvg!)[0];
  if (dipper) out.push({ key: 'dipBuyer', symbol: dipper.symbol, pct: dipper.dipVsAvg!, buys: dipper.buys });

  // 3. One holding is a large share of cost basis.
  const top = m.concentration?.weights[0];
  if (top && top.weight >= 0.3 && (m.concentration?.weights.length ?? 0) > 1) {
    out.push({ key: 'concentrated', symbol: top.symbol, pct: top.weight });
  }

  // 4. The current monthly streak is the longest ever.
  if (m.kpis.streak >= 3 && m.kpis.streak === m.kpis.streakMax)
    out.push({ key: 'streakRecord', months: m.kpis.streak });

  // 5. The month with the cheapest effective FX paid.
  if (m.kpis.avgFx && m.fx.days.length >= 6) {
    const perMonth = new Map<string, { thb: number; ccy: number }>();
    for (const t of buys) {
      if (!t.gross.thb || t.market !== 'OFFSHORE') continue;
      const k = t.tradeDate.slice(0, 7);
      const a = perMonth.get(k) ?? { thb: 0, ccy: 0 };
      perMonth.set(k, { thb: a.thb + Number(t.gross.thb), ccy: a.ccy + Number(t.gross.ccy) });
    }
    const months = [...perMonth].filter(([, a]) => a.ccy > 0).map(([k, a]) => ({ month: k, fx: a.thb / a.ccy }));
    const cheapest = months.sort((a, b) => a.fx - b.fx)[0];
    if (months.length >= 3 && cheapest && cheapest.fx < m.kpis.avgFx * 0.99) {
      out.push({ key: 'cheapestFx', month: cheapest.month, fx: cheapest.fx, avgFx: m.kpis.avgFx });
    }
  }

  // 6. Fees as a share of trading fell over the last 3 months.
  const recentFrom = shiftMonths(today.slice(0, 7), -3);
  const recent = m.fees.months.map((mo, i) => ({ mo, i })).filter((x) => x.mo > recentFrom);
  const earlier = m.fees.months.map((mo, i) => ({ mo, i })).filter((x) => x.mo <= recentFrom);
  const pctOf = (xs: { i: number }[]) => {
    const fee = xs.reduce((s, x) => s + m.fees.fee[x.i]!, 0);
    const gross = xs.reduce((s, x) => s + m.fees.gross[x.i]!, 0);
    return gross > 0 ? fee / gross : null;
  };
  const r = pctOf(recent);
  const e = pctOf(earlier);
  if (r !== null && e !== null && earlier.length >= 3 && r < e * 0.8)
    out.push({ key: 'feeDrop', recentPct: r, earlierPct: e });

  return out.slice(0, MAX);
}

function shiftMonths(m: string, by: number): string {
  const [y, mm] = m.split('-').map(Number) as [number, number];
  const n = y * 12 + (mm - 1) + by;
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`;
}
