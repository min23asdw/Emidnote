import { describe, expect, it } from 'vitest';
import {
  buildDashboard,
  OTHER,
  SANKEY_HELD,
  SANKEY_IN,
  SANKEY_SOLD,
  type DashFilters,
} from '@/features/dashboard/model';
import { sampleTransactions } from '@/features/dashboard/sample';
import { buildInsights } from '@/features/dashboard/insights';
import { sectorOf } from '@/config/sectors';
import { tx } from './domain.helpers';

const TODAY = '2026-10-04';
const ALL: DashFilters = { symbols: [], market: 'OFFSHORE', currency: 'THB' };
const sample = sampleTransactions(TODAY);
const sum = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0);

describe('sample data', () => {
  it('is deterministic, plausible and never real (in memory only)', () => {
    expect(sampleTransactions(TODAY)).toEqual(sample);
    expect(sample.length).toBeGreaterThan(100);
    expect(new Set(sample.map((t) => t.type))).toEqual(new Set(['BUY', 'SEL', 'REW']));
    expect(sample.every((t) => t.documentId === 'sample' && t.tradeDate <= TODAY)).toBe(true);
  });
});

describe('dashboard model (spec §6.2)', () => {
  const m = buildDashboard(sample, [], ALL, TODAY);
  const buys = sample.filter((t) => t.type === 'BUY');
  const buyTHB = sum(buys.map((t) => Number(t.total.thb)));

  it('KPIs agree with the trades', () => {
    expect(m.empty).toBe(false);
    expect(m.kpis.buys).toBe(buys.length);
    expect(m.kpis.tickers).toBe(new Set(buys.map((t) => t.symbol)).size);
    const sells = sum(sample.filter((t) => t.type === 'SEL').map((t) => Number(t.total.thb)));
    expect(m.kpis.invested).toBeCloseTo(buyTHB - sells, 4);
    expect(m.kpis.avgFx).toBeGreaterThan(31);
    expect(m.kpis.feePct).toBeGreaterThan(0.001);
    expect(m.kpis.streakMax).toBeGreaterThan(3);
  });

  it('the heatmap, monthly bars and cumulative line all add up to the money bought', () => {
    expect(sum(m.heatmap.days.map(([, v]) => v))).toBeCloseTo(buyTHB, 4);
    const monthly = sum(m.monthly.series.flatMap((s) => s.data));
    expect(monthly).toBeCloseTo(buyTHB, 4);
    expect(m.monthly.cumulative.at(-1)).toBeCloseTo(buyTHB, 4);
    expect(m.monthly.series.length).toBeLessThanOrEqual(9); // top 8 + other
    expect(m.monthly.series.map((s) => s.name)).toContain(OTHER);
    expect(m.monthly.months[0]! < m.monthly.months.at(-1)!).toBe(true);
  });

  it('monthly sales add up to the money received from sales, on the same months', () => {
    const sellTHB = sum(sample.filter((t) => t.type === 'SEL').map((t) => Number(t.total.thb)));
    expect(sellTHB).toBeGreaterThan(0);
    expect(sum(m.monthlySells.series.flatMap((s) => s.data))).toBeCloseTo(sellTHB, 4);
    expect(m.monthlySells.cumulative.at(-1)).toBeCloseTo(sellTHB, 4);
    expect(sum(m.heatmap.sellDays.map(([, v]) => v))).toBeCloseTo(sellTHB, 4);
    expect(m.monthlySells.months).toEqual(m.monthly.months);
  });

  it('timeline rows are sorted by money invested, with the average cost line', () => {
    const inv = m.timeline.map((t) => t.invested);
    expect(inv).toEqual([...inv].sort((a, b) => b - a));
    expect(m.timeline[0]!.avg.length).toBeGreaterThan(0);
  });

  it('the money-flow sankey balances: in = sold + held for every ticker', () => {
    const into = new Map<string, number>();
    const out = new Map<string, number>();
    for (const l of m.sankey.links) {
      if (l.source === SANKEY_IN) into.set(l.target, l.value);
      else if (l.target === SANKEY_SOLD || l.target === SANKEY_HELD)
        out.set(l.source, (out.get(l.source) ?? 0) + l.value);
    }
    expect(into.size).toBeGreaterThan(3);
    for (const [s, v] of into) expect(out.get(s)).toBeCloseTo(v, 6);
    expect(m.sankey.nodes.map((n) => n.name)).toEqual(expect.arrayContaining([SANKEY_IN, SANKEY_SOLD, SANKEY_HELD]));
  });

  it('exchange, sector, size and weekday breakdowns cover every buy', () => {
    expect(sum(m.exchanges.map((x) => x.value))).toBeCloseTo(buyTHB, 4);
    expect(sum(m.sectors.map((x) => x.value))).toBeCloseTo(buyTHB, 4);
    expect(sum(m.sizes.map((b) => b.count))).toBe(buys.length);
    expect(sum(m.weekdays)).toBe(buys.length);
    expect(m.weekdays[5]! + m.weekdays[6]!).toBe(0); // no weekend trades
  });

  it('fees, FX, capital, DBI and DCA are present', () => {
    expect(m.fees.months.length).toBe(m.fees.fee.length);
    expect(m.fx.days.length).toBe(new Set(buys.map((t) => t.tradeDate)).size);
    expect(m.fx.days.reduce((s, [, , n]) => s + n, 0)).toBe(buys.length);
    expect(m.capital.thb.at(-1)).toBeCloseTo(m.kpis.invested, 4);
    expect(m.dbi.overall).not.toBeNull();
    expect(m.dbi.points.length).toBeGreaterThan(10);
    expect(m.dca.scores.length).toBeGreaterThan(3);
    expect(m.concentration?.weights.length).toBeGreaterThan(3);
  });

  it('a memo makes switching currency reuse the ledger and metrics, with identical results', () => {
    const memo = new Map<string, unknown>();
    const first = buildDashboard(sample, [], { ...ALL, currency: 'USD' }, TODAY, memo);
    const size = memo.size;
    const thb = buildDashboard(sample, [], ALL, TODAY, memo);
    expect(memo.size).toBe(size); // nothing recomputed
    expect(thb).toEqual(m);
    expect(first.dbi).toBe(thb.dbi); // the very same objects
    buildDashboard(sample, [], { ...ALL, from: '2026-01-01' }, TODAY, memo);
    expect(memo.size).toBeGreaterThan(size); // a new period is computed afresh
  });

  it('USD view shows trade-currency amounts; THB value becomes the secondary figure', () => {
    const usd = buildDashboard(sample, [], { ...ALL, currency: 'USD' }, TODAY);
    expect(usd.currency).toBe('USD');
    expect(usd.kpis.investedOther).toBeCloseTo(m.kpis.invested, 4);
    expect(usd.kpis.invested).toBeLessThan(m.kpis.invested / 25);
  });

  it('filters by date range and ticker; holdings come from all history up to the end date', () => {
    const f = buildDashboard(sample, [], { ...ALL, from: '2026-01-01', to: '2026-06-30', symbols: ['NVDA'] }, TODAY);
    expect(f.range!.first >= '2026-01-01' && f.range!.last <= '2026-06-30').toBe(true);
    expect(f.timeline.map((t) => t.symbol)).toEqual(['NVDA']);
    expect(f.allSymbols.length).toBeGreaterThan(5); // the ticker picker still lists everything
    expect(f.concentration!.weights.map((w) => w.symbol)).toEqual(['NVDA']);
    // the capital line keeps its running total from before the range
    expect(f.capital.dates[0]! >= '2026-01-01').toBe(true);
    expect(f.capital.thb[0]!).toBeGreaterThan(0);
  });

  it('BOT FX notes from documents in range, voided ones left out', () => {
    const docs = [
      { effectiveDate: '2026-02-01', fxNote: { rate: '33.1000', source: 'BOT_AVG_BUY_TT' as const } },
      { effectiveDate: '2026-02-02', fxNote: { rate: '33.2000', source: 'BOT_AVG_BUY_TT' as const }, voidedBy: 'x' },
      { effectiveDate: '2020-01-01', fxNote: { rate: '30', source: 'BOT_AVG_BUY_TT' as const } },
    ];
    expect(buildDashboard(sample, docs, { ...ALL, from: '2025-01-01' }, TODAY).fx.bot).toEqual([['2026-02-01', 33.1]]);
  });

  it('empty and Thai-market states', () => {
    const none = buildDashboard([], [], ALL, TODAY);
    expect(none.empty).toBe(true);
    expect(none.range).toBeNull();
    expect(none.monthly.series).toEqual([]);
    expect(none.concentration).toBeNull();
    const th = [
      tx({ date: '2025-01-02', type: 'BUY', symbol: 'PTT', market: 'TH', units: '100', gross: ['3300.00', '3300.00'] }),
    ];
    const t = buildDashboard(th, [], { ...ALL, market: 'TH', currency: 'USD' }, TODAY);
    expect(t.currency).toBe('THB'); // a Thai portfolio is always THB
    expect(t.kpis.avgFx).toBeNull();
    expect(t.kpis.investedOther).toBeNull();
    expect(t.exchanges).toEqual([{ name: 'TH', value: 3300 }]);
    expect(buildDashboard(th, [], ALL, TODAY).empty).toBe(true); // no offshore trades
  });
});

describe('insights (spec §6.2 #14)', () => {
  it('produce at most 4 template facts from the sample', () => {
    const m = buildDashboard(sample, [], ALL, TODAY);
    expect(m.insights.length).toBeGreaterThan(0);
    expect(m.insights.length).toBeLessThanOrEqual(4);
  });

  it('each rule fires on data made for it', () => {
    const buy = (date: string, symbol: string, price: string, units = '1') =>
      tx({ date, type: 'BUY', symbol, units, gross: [price, String(Number(price) * 34)] });
    const txs = [
      // NVDA: one buy a month, then 4 in Sep 2026 (busy month); prices falling (below average each time)
      ...['2026-05-04', '2026-06-01', '2026-07-06', '2026-08-03'].map((d, i) => buy(d, 'NVDA', String(200 - i * 10))),
      ...['2026-09-01', '2026-09-08', '2026-09-15', '2026-09-22'].map((d, i) => buy(d, 'NVDA', String(150 - i * 5))),
      buy('2026-05-04', 'KO', '60'),
    ];
    const m = buildDashboard(txs, [], ALL, '2026-09-30');
    const keys = m.insights.map((i) => i.key);
    expect(keys).toContain('busyMonth');
    expect(keys).toContain('dipBuyer');
    expect(keys).toContain('concentrated');
    expect(keys).toContain('streakRecord');
    expect(m.insights.find((i) => i.key === 'busyMonth')).toMatchObject({ symbol: 'NVDA', count: 4, month: '2026-09' });
  });

  it('cheapest-FX and fee-drop rules', () => {
    const txs = Array.from({ length: 12 }, (_, i) => {
      const date = `2026-${String(i + 1).padStart(2, '0')}-05`;
      const fx = i === 4 ? 31 : 35;
      const fee = i >= 9 ? '0.01' : '0.50';
      return tx({
        date,
        type: 'BUY',
        symbol: 'VOO',
        units: '1',
        gross: ['100.00', String(100 * fx)],
        fee: [fee, String(Number(fee) * fx)],
      });
    });
    const m = buildDashboard(txs, [], ALL, '2026-12-20');
    const keys = buildInsights(m, txs, '2026-12-20').map((i) => i.key);
    expect(keys).toEqual(expect.arrayContaining(['cheapestFx', 'feeDrop']));
  });
});

describe('sectors', () => {
  it('maps common tickers and option underlyings; unknown is null', () => {
    expect(sectorOf('NVDA')).toBe('Technology');
    expect(sectorOf('NVDA250822C00180000', 'NVDA')).toBe('Technology');
    expect(sectorOf('brk.b')).toBe('Financials');
    expect(sectorOf('ZZZZ')).toBeNull();
  });
});
