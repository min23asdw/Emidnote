import type { BridgeKey, BridgeModel, Ccy } from './wealthModel';

/**
 * The numbers on the portfolio summary card (Summary.tsx), read from models the dashboard already built: the bridge
 * for value and gains, plus one small extra per card. Pure, so the card only formats.
 */

export interface KpiSummaryInput {
  currency: Ccy;
  kpis: { invested: number; buys: number; avgFx: number | null };
  bridge: Pick<BridgeModel, 'steps'> | null;
  pnl: { held: readonly { cost: number }[] };
  identity: { winRate: number | null; sells: number };
  concentration: { weights: readonly { symbol: string; weight: number }[] } | null;
  /** Bank of Thailand rates noted on the statements, oldest first. */
  fxBot: readonly (readonly [string, number])[];
  capital: { thb: readonly number[]; ccy: readonly number[] };
}

export interface KpiSummary {
  /** Value held + net dividends; value held when there are no dividends; null without a bridge. */
  total: number | null;
  held: number | null;
  realized: number;
  unrealized: number;
  divNet: number;
  divWht: number;
  hasDividends: boolean;
  /** Realized + unrealized + net dividends. */
  gain: number;
  /** Gain ÷ net invested. */
  gainPct: number | null;
  bought: number | null;
  sold: number | null;
  winRate: number | null;
  sells: number;
  /** Unrealized ÷ cost still held. */
  unrealizedPct: number | null;
  /** Bought ÷ number of buys. */
  avgBuy: number | null;
  top: { symbol: string; weight: number } | null;
  fxLast: number | null;
  /** Average FX paid − latest noted rate: above zero means paid more baht per dollar than now. */
  fxDiff: number | null;
  /** Net invested over time, at most SPARK_MAX points. */
  spark: number[];
}

const SPARK_MAX = 60;

const sum = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0);

function stepValue(b: KpiSummaryInput['bridge'], key: BridgeKey): number | null {
  return b?.steps.find((s) => s.key === key)?.value ?? null;
}

/** Every n-th point, always keeping the first and the last so the line starts and ends where the data does. */
export function downsample(xs: readonly number[], max: number): number[] {
  if (xs.length <= max) return [...xs];
  const stride = (xs.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => xs[Math.round(i * stride)]!);
}

function topHolding(c: KpiSummaryInput['concentration']): KpiSummary['top'] {
  if (!c || c.weights.length === 0) return null;
  const top = c.weights.reduce((a, w) => (w.weight > a.weight ? w : a));
  return { symbol: top.symbol, weight: top.weight };
}

export function buildKpiSummary(p: KpiSummaryInput): KpiSummary {
  const b = p.bridge;
  const held = stepValue(b, 'held');
  const realized = stepValue(b, 'realized') ?? 0;
  const unrealized = stepValue(b, 'unrealized') ?? 0;
  const divGross = stepValue(b, 'divGross');
  const divWht = -(stepValue(b, 'wht') ?? 0);
  const divNet = divGross === null ? 0 : divGross - divWht;
  const gain = realized + unrealized + divNet;
  const bought = stepValue(b, 'bought');
  const sold = stepValue(b, 'sold');
  const costHeld = sum(p.pnl.held.map((h) => h.cost));
  const fxLast = p.fxBot.at(-1)?.[1] ?? null;
  return {
    total: stepValue(b, 'total') ?? held,
    held,
    realized,
    unrealized,
    divNet,
    divWht: divGross === null ? 0 : divWht,
    hasDividends: divGross !== null,
    gain,
    gainPct: b && p.kpis.invested > 0 ? gain / p.kpis.invested : null,
    bought,
    sold: sold === null ? null : -sold,
    winRate: p.identity.winRate,
    sells: p.identity.sells,
    unrealizedPct: costHeld > 0 ? unrealized / costHeld : null,
    avgBuy: bought !== null && p.kpis.buys > 0 ? bought / p.kpis.buys : null,
    top: topHolding(p.concentration),
    fxLast,
    fxDiff: fxLast !== null && p.kpis.avgFx !== null ? p.kpis.avgFx - fxLast : null,
    spark: downsample(p.currency === 'THB' ? p.capital.thb : p.capital.ccy, SPARK_MAX),
  };
}
