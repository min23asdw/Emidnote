import { describe, expect, it } from 'vitest';
import Decimal from 'decimal.js';
import fc from 'fast-check';
import { taxTable } from '@/domain/tax/brackets';
import { dividendCoveredByCredit, planScenarios, waterFill, type FillYear } from '@/domain/tax/optimizer';
import { dividendsWithoutTreaty, todayBangkok } from '@/domain/tax/w8ben';
import { buildTaxModel } from '@/domain/tax/model';
import { DEFAULT_TAX_SETTINGS } from '@/domain/tax/types';
import { tx } from './domain.helpers';

const eq = (a: string | undefined, b: string) => expect(new Decimal(a ?? 'NaN').eq(b), `${a} = ${b}`).toBe(true);
const B = taxTable(2025).table.brackets;
const yr = (year: number, base: string, extra: Partial<FillYear> = {}): FillYear => ({
  year,
  base,
  brackets: B,
  ...extra,
});

describe('water-filling optimizer (spec §7.5)', () => {
  it('fills the cheapest bracket gaps across years', () => {
    // all in one year: tax(100k + 400k) = 27,500; spread: 200k each year → tax(300k) = 7,500 × 2
    const r = waterFill([yr(2026, '100000'), yr(2027, '100000')], '400000');
    expect(r.years.map((y) => y.amount)).toEqual(['200000', '200000']);
    eq(r.totalTax, '15000');
    expect(r.feasible).toBe(true);
    eq(r.unplaced, '0');
  });

  it('respects minimums and maximums, and reports what cannot be placed', () => {
    const r = waterFill([yr(2026, '0', { min: '300000' }), yr(2027, '0', { max: '100000' })], '450000');
    expect(r.years.map((y) => y.amount)).toEqual(['350000', '100000']);
    const capped = waterFill([yr(2026, '0', { max: '10' })], '100');
    eq(capped.unplaced, '90');
    const short = waterFill([yr(2026, '0', { min: '500' })], '100');
    expect(short.feasible).toBe(false);
    eq(short.years[0]!.amount, '100');
  });

  it('a year with unused deductions (negative base) takes income first', () => {
    const r = waterFill([yr(2026, '200000'), yr(2027, '-60000')], '100000');
    eq(r.years[1]!.amount, '100000');
    eq(r.totalTax, '0');
  });

  it('never beats brute force on a grid (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -60_000, max: 3_000_000 }),
        fc.integer({ min: -60_000, max: 3_000_000 }),
        fc.integer({ min: 0, max: 2_000_000 }),
        (a, b, g) => {
          const best = new Decimal(waterFill([yr(1, String(a)), yr(2, String(b))], String(g)).totalTax);
          for (let k = 0; k <= 20; k++) {
            const x = Math.round((g * k) / 20);
            const t = new Decimal(waterFill([yr(1, String(a))], String(x)).totalTax).plus(
              waterFill([yr(2, String(b))], String(g - x)).totalTax,
            );
            if (t.lt(best.minus('0.000001'))) return false;
          }
          return true;
        },
      ),
      { numRuns: 150 },
    );
  });
});

describe('scenario planner (spec §7.5)', () => {
  const input = {
    years: [yr(2026, '431000'), yr(2027, '431000'), yr(2028, '431000')],
    targetTHB: '700000',
    fx: '35',
    exemptUSD: '10000', // 350,000 THB of principal
    incomeUSD: '20000', // 700,000 THB of gains
    recentIncomeUSD: '5000',
    unrealizedLossTHB: '50000',
  };

  it('compares strategies and recommends the cheapest real, conservative one', () => {
    const p = planScenarios(input);
    eq(p.remitTHB, '700000');
    const s = Object.fromEntries(p.scenarios.map((x) => [x.id, x]));
    eq(s.PRINCIPAL_FIRST!.taxableTHB, '350000');
    eq(s.PRINCIPAL_FIRST!.taxTHB, '50600'); // tax(781,000) − tax(431,000) = 71,200 − 20,600
    expect(new Decimal(s.PRO_RATA_NOW!.taxableTHB).toFixed(2)).toBe('466666.67'); // 2/3 of 700,000
    eq(s.SPREAD!.taxTHB, '42150'); // 3 × 69,000 at 10% (up to 500k each year) + 143,000 at 15%
    eq(s.LOSS_HARVEST_NET!.taxableTHB, '300000');
    expect(s.LOSS_HARVEST_NET!.needsNetting).toBe(true);
    eq(s.DONT_REMIT!.netCashTHB, '0');
    expect(s.DRAFT_2Y!.simulated).toBe(true);
    eq(s.DRAFT_2Y!.taxableTHB, '175000');
    expect(p.recommended).toBe('SPREAD');
  });

  it('needing the money now pins part of the taxable income to the first year', () => {
    const p = planScenarios({ ...input, needNowTHB: '600000' });
    const spread = p.scenarios.find((x) => x.id === 'SPREAD')!;
    expect(new Decimal(spread.perYear![0]!.amount).gte(250000)).toBe(true);
  });

  it('caps the target at what the pools hold, and handles one year / nothing to bring', () => {
    const p = planScenarios({ ...input, years: [input.years[0]!], targetTHB: '2000000', unrealizedLossTHB: '0' });
    eq(p.remitTHB, '1050000');
    eq(p.shortTHB, '950000');
    expect(p.scenarios.some((x) => x.id === 'SPREAD' || x.id === 'LOSS_HARVEST_NET')).toBe(false);
    const none = planScenarios({ ...input, exemptUSD: '0', incomeUSD: '0' });
    expect(none.recommended).toBeNull();
    eq(none.scenarios[0]!.effectiveRate, '0');
    expect(() => planScenarios({ ...input, years: [] })).toThrow();
  });

  it('dividends cost no extra tax at a marginal rate ≤ 15%', () => {
    expect(dividendCoveredByCredit('431000', B)).toBe(true);
    expect(dividendCoveredByCredit('800000', B)).toBe(false);
  });
});

describe('W-8BEN (spec §7.8, as changed in M6: Dime renews it)', () => {
  it('flags dividends withheld at about 30%', () => {
    const d = (id: string, gross: string, wht: string) => ({
      id,
      symbol: 'KO',
      payDate: '2026-01-01',
      grossUSD: gross,
      whtUSD: wht,
      whtRate: '',
      netUSD: '0',
    });
    expect(dividendsWithoutTreaty([d('a', '10', '1.5'), d('b', '10', '3'), d('c', '0', '0')]).map((x) => x.id)).toEqual(
      ['b'],
    );
  });
  it('today in Bangkok', () => {
    expect(todayBangkok(new Date('2026-10-04T18:00:00Z'))).toBe('2026-10-05');
  });
});

describe('buildTaxModel', () => {
  const txs = [
    tx({ date: '2024-02-10', type: 'BUY', units: '10', gross: ['1000', '36000'] }),
    tx({ date: '2024-06-10', type: 'SEL', units: '5', gross: ['700', '24500'] }),
    tx({ date: '2024-06-10', type: 'BUY', symbol: 'PTT', units: '100', gross: ['3000', '3000'], market: 'TH' }),
    tx({ date: '2024-07-10', type: 'SEL', symbol: 'PTT', units: '100', gross: ['9000', '9000'], market: 'TH' }),
    tx({ date: '2024-08-10', type: 'BUY', symbol: 'LOSS', units: '1', gross: ['100', '3500'] }),
    tx({ date: '2024-08-11', type: 'SEL', units: '1', gross: ['999', '999'], excluded: true }),
  ];
  const model = buildTaxModel({
    transactions: txs,
    movements: [
      {
        id: 'in',
        date: '2024-02-01',
        kind: 'THB_TO_USD',
        amountUSD: '1000',
        isRemittanceToThailand: false,
        source: 'MANUAL',
      },
      {
        id: 'home',
        date: '2025-03-01',
        kind: 'USD_TO_THB',
        amountUSD: '1200',
        fx: '34',
        isRemittanceToThailand: true,
        source: 'MANUAL',
      },
    ],
    dividends: [],
    taxYears: [
      { year: 2025, residentDays: 300, otherIncome: [{ id: 's', section: '40(1)', amount: '600000' }], deductions: [] },
    ],
    settings: { ...DEFAULT_TAX_SETTINGS, pre2024USD: '0' },
    draftTwoYear: false,
    today: '2026-10-04',
  });

  it('uses offshore, counted rows only; gains come from FIFO matches', () => {
    // gain = 700 − 500 = 200 USD; the Thai sale and the excluded row are ignored
    expect(model.allocation.pools.find((p) => p.id === 'GAIN_2024')).toMatchObject({ inUSD: '200' });
    const y2025 = model.years.find((y) => y.year === 2025)!;
    eq(y2025.foreign!.gainTHB, '6800'); // 200 × 34
    eq(y2025.reference.assessable.gain, '6500'); // 24,500 − 18,000
    eq(y2025.main.assessable.total, '606800');
    expect(y2025.resident).toBe(true);
    expect(model.years.map((y) => y.year)).toEqual([2024, 2025, 2026]); // 2024 has a sale
    expect(model.years.find((y) => y.year === 2026)!.resident).toBeNull();
    eq(model.balances.PRINCIPAL, '0');
    expect(model.comparison).toHaveLength(4);
  });

  it('reports what the planner needs', () => {
    eq(model.recentIncomeUSD(2025), '0');
    expect(new Decimal(model.unrealizedLossTHB).gte(0)).toBe(true);
    expect(model.hasOptionGains).toBe(false);
    expect(model.hasZeroCostRewardSales).toBe(false);
  });

  it('flags options and zero-cost rewards, measures unrealized losses, uses BOT rates', () => {
    const m = buildTaxModel({
      transactions: [
        tx({ date: '2025-01-02', type: 'BUY', symbol: 'DIP', units: '1', gross: ['100', '3500'] }),
        tx({ date: '2025-01-03', type: 'BUY', symbol: 'DIP', units: '1', gross: ['50', '1750'] }),
        tx({ date: '2025-01-04', type: 'REW', symbol: 'FREE', units: '1', gross: ['0', '0'] }),
        tx({ date: '2025-01-05', type: 'SEL', symbol: 'FREE', units: '1', gross: ['10', '350'] }),
        {
          ...tx({ date: '2025-01-06', type: 'BUY', symbol: 'OPT', units: '1', gross: ['7', '245'] }),
          instrument: 'OPTION' as const,
        },
        {
          ...tx({ date: '2025-01-07', type: 'SEL', symbol: 'OPT', units: '1', gross: ['9', '315'] }),
          instrument: 'OPTION' as const,
        },
      ],
      movements: [
        {
          id: 'home',
          date: '2025-02-01',
          kind: 'USD_TO_THB',
          amountUSD: '5',
          isRemittanceToThailand: true,
          source: 'MANUAL',
        },
      ],
      dividends: [],
      taxYears: [],
      settings: { ...DEFAULT_TAX_SETTINGS, costMethod: 'FIFO' },
      draftTwoYear: true,
      fxByDate: new Map([['2025-02-01', '33']]),
      today: '2025-06-01',
    });
    expect(m.hasOptionGains).toBe(true);
    expect(m.hasZeroCostRewardSales).toBe(true);
    eq(m.unrealizedLossTHB, '1750'); // cost 5,250; 2 × 50 USD × 35
    expect(m.allocation.allocations[0]).toMatchObject({ fx: '33', fxSource: 'TABLE' });
    // principal (estimated from the purchases) or the simulated draft rule: nothing here is taxable
    expect(m.allocation.allocations[0]!.parts.every((p) => !p.taxable)).toBe(true);
    eq(m.recentIncomeUSD(2025), '12'); // the 5 USD sent home came out of principal, so all 12 of income is still abroad
    expect(m.years[0]!.resident).toBeNull();
  });
});

describe('review fixes', () => {
  it('the planner base includes foreign income already brought in that year (audit HIGH)', () => {
    // 500,000 THB of 2026 gains already brought home, no other income: net 440,000
    const m = buildTaxModel({
      transactions: [
        tx({ date: '2026-01-02', type: 'BUY', units: '1', gross: ['1000', '34000'] }),
        tx({ date: '2026-02-02', type: 'SEL', units: '1', gross: ['21000', '714000'] }),
      ],
      movements: [
        {
          id: 'h',
          date: '2026-03-01',
          kind: 'USD_TO_THB',
          amountUSD: '20000',
          fx: '25',
          isRemittanceToThailand: true,
          source: 'MANUAL',
        },
      ],
      dividends: [],
      taxYears: [],
      settings: { ...DEFAULT_TAX_SETTINGS, policy: 'GAINS_FIRST' },
      draftTwoYear: false,
      today: '2026-10-04',
    });
    const y = m.years.find((x) => x.year === 2026)!;
    eq(y.baseNet, '-60000');
    eq(y.planBase, '440000');
    // 300,000 more on top: tax(740k) − tax(440k)
    const p = planScenarios({
      years: [{ year: 2026, base: y.planBase, brackets: B }],
      targetTHB: '300000',
      fx: '25',
      exemptUSD: '0',
      incomeUSD: '12000',
      recentIncomeUSD: '0',
      unrealizedLossTHB: '0',
    });
    eq(p.scenarios.find((s) => s.id === 'PRINCIPAL_FIRST')!.taxTHB, '42000');
  });
});
