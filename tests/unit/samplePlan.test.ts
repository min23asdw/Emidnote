import { describe, expect, it } from 'vitest';
import { samplePlan, SAMPLE_END } from '@/features/demo/samplePlan';
import { DEMO_NOTES } from '@/features/demo/demoNotes';
import { hasSamplePath } from '@/features/dashboard/samplePrices';
import { sampleDividends, sampleTransactions } from '@/features/dashboard/sample';
import { sampleCash, sampleCashUpTo, sampleStatements } from '@/features/dashboard/sampleStatements';
import { buildDashboard } from '@/features/dashboard/model';

const rows = samplePlan().flatMap((n) => n.rows.map((r) => ({ ...r, date: n.date })));

describe('sample plan', () => {
  it('is deterministic', () => {
    expect(JSON.stringify(samplePlan())).toBe(JSON.stringify(samplePlan()));
  });

  it('has the volume of an active investor', () => {
    const sells = rows.filter((r) => r.type === 'SEL');
    expect(samplePlan().length).toBeGreaterThanOrEqual(80);
    expect(samplePlan().length).toBeLessThanOrEqual(100);
    expect(rows.length).toBeGreaterThanOrEqual(430);
    expect(rows.length).toBeLessThanOrEqual(540);
    expect(new Set(rows.map((r) => r.symbol)).size).toBeGreaterThanOrEqual(20);
    expect(sells.length).toBeGreaterThanOrEqual(55);
    expect(sells.length).toBeLessThanOrEqual(75);
    expect(new Set(sells.map((r) => r.date)).size).toBeGreaterThanOrEqual(30);
    expect(rows.some((r) => r.type === 'REW')).toBe(true);
    expect(samplePlan().at(-1)!.date <= SAMPLE_END).toBe(true);
  });

  it('never sells more than it holds, and ends with 12-15 open positions', () => {
    const held = new Map<string, number>();
    for (const r of rows) {
      const next = (held.get(r.symbol) ?? 0) + (r.type === 'SEL' ? -1 : 1) * Number(r.units);
      expect(next).toBeGreaterThanOrEqual(-1e-9);
      held.set(r.symbol, next);
    }
    const open = [...held.values()].filter((u) => u > 1e-6).length;
    expect(open).toBeGreaterThanOrEqual(12);
    expect(open).toBeLessThanOrEqual(15);
  });

  it('prices every symbol and keeps one row per ticker per note', () => {
    for (const r of rows) expect(hasSamplePath(r.symbol)).toBe(true);
    for (const n of samplePlan()) expect(new Set(n.rows.map((r) => r.symbol)).size).toBe(n.rows.length);
  });

  it('feeds the demo notes with exactly one misprint', () => {
    expect(DEMO_NOTES.length).toBe(samplePlan().length);
    expect(DEMO_NOTES.filter((n) => n.misprint).length).toBe(1);
    expect(new Set(DEMO_NOTES.map((n) => n.note.inv)).size).toBe(DEMO_NOTES.length);
    expect(DEMO_NOTES[0]!.note.inv).toMatch(/^DIMEOS\d{8}\d{6}$/);
  });
});

describe('sample ledger, cash and statements', () => {
  const today = '2026-11-13';
  const txs = sampleTransactions(today);
  const divs = sampleDividends(today, txs);
  const cash = sampleCash(txs, divs);
  const docs = sampleStatements(today, txs, divs, cash);

  it('is the plan up to today', () => {
    expect(txs.length).toBe(rows.length);
    expect(sampleTransactions('2025-01-01').every((t) => t.tradeDate <= '2025-01-01')).toBe(true);
  });

  it('keeps the USD account above zero and sends some money home', () => {
    expect(Math.min(...cash.balance.map((b) => b.cash))).toBeGreaterThan(0);
    expect(cash.movements.filter((m) => m.home).length).toBeGreaterThanOrEqual(2);
  });

  it('has a statement per month whose holdings match the ledger', () => {
    expect(docs.length).toBeGreaterThanOrEqual(26);
    const last = docs.at(-1)!.statement!;
    const units = new Map<string, number>();
    for (const t of txs.filter((x) => x.tradeDate <= last.asOf)) {
      units.set(t.symbol, (units.get(t.symbol) ?? 0) + (t.type === 'SEL' ? -1 : 1) * Number(t.units));
    }
    for (const h of last.holdings!) expect(Number(h.shares)).toBeCloseTo(units.get(h.symbol)!, 6);
  });

  it('does not count dividends twice (statement estimates add nothing to the ledger)', () => {
    const model = buildDashboard(
      txs,
      docs,
      { symbols: [], market: 'OFFSHORE', currency: 'USD' },
      today,
      new Map(),
      {},
      undefined,
      divs,
      {},
    );
    expect(model.dividends.estimated).toBe(false);
    const paid = divs.reduce((s, d) => s + Number(d.grossUSD), 0);
    expect(model.dividends.total.gross).toBeCloseTo(paid, 1);
    expect(model.balance.dates.length).toBe(docs.length);
  });
});

describe('sample cash on an earlier day', () => {
  const early = '2025-06-15';
  const fullTxs = sampleTransactions('2026-11-13');
  const full = sampleCash(fullTxs, sampleDividends('2026-11-13', fullTxs));
  const txs = sampleTransactions(early);
  const divs = sampleDividends(early, txs);

  it('is the full plan cut at that day, so a month does not change with the date', () => {
    const cut = sampleCashUpTo(early);
    expect(cut.movements).toEqual(full.movements.filter((m) => m.date <= early));
    expect(cut.balance).toEqual(full.balance.filter((b) => b.date <= early));
    expect(cut.movements.length).toBeGreaterThan(0);
  });

  it('gives statements equal to the full-plan ones up to that day, with USD cash never below zero', () => {
    const docs = sampleStatements(early, txs, divs);
    const all = sampleStatements('2026-11-13', fullTxs, sampleDividends('2026-11-13', fullTxs));
    expect(docs).toEqual(all.filter((d) => d.statement!.asOf <= early));
    for (const d of docs) expect(Number(d.statement!.cashUSD)).toBeGreaterThanOrEqual(0);
    expect(Math.min(...sampleCashUpTo(early).balance.map((b) => b.cash))).toBeGreaterThan(0);
  });

  it('pays no dividend on a weekend', () => {
    for (const d of sampleDividends('2026-11-13', fullTxs)) {
      expect([0, 6]).not.toContain(new Date(`${d.payDate}T00:00:00Z`).getUTCDay());
    }
  });
});
