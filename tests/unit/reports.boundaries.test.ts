import { describe, expect, it } from 'vitest';
import Decimal from 'decimal.js';
import { taxTable } from '@/domain/tax/brackets';
import { dividendCoveredByCredit, planScenarios, waterFill } from '@/domain/tax/optimizer';
import { estimatePrincipal } from '@/domain/tax/principalEstimate';
import { dividendsFromStatements, type StatementPoint } from '@/domain/tax/statementDividends';
import { salesReport } from '@/domain/tax/salesReport';
import { runLedger } from '@/domain/lots';
import { buildTaxModel, emptyTaxYear } from '@/domain/tax/model';
import { DEFAULT_TAX_SETTINGS, type CashMovement, type Dividend } from '@/domain/tax/types';
import { tx } from './domain.helpers';

/** Edge cases found by mutation testing; every expected value is worked out by hand in the comment beside it. */
const eq = (a: string | null | undefined, b: string) => expect(new Decimal(a ?? 'NaN').eq(b), `${a} = ${b}`).toBe(true);
const B = taxTable(2025).table.brackets;

describe('principal estimate edge cases', () => {
  it('a withdrawal larger than the virtual balance floors at zero (it is not a debt)', () => {
    const trades = [
      tx({ id: 'b1', date: '2025-01-10', type: 'BUY', symbol: 'AAA', units: '1', gross: ['100', '3500'] }),
      tx({ id: 's1', date: '2025-02-10', type: 'SEL', symbol: 'AAA', units: '1', gross: ['100', '3400'] }),
      tx({ id: 'b2', date: '2025-04-10', type: 'BUY', symbol: 'BBB', units: '1', gross: ['50', '1700'] }),
    ];
    const out: CashMovement = {
      id: 'w', date: '2025-03-10', kind: 'WITHDRAW_USD', amountUSD: '300', isRemittanceToThailand: false, source: 'MANUAL',
    };
    // 100 fresh; +100 proceeds; −300 floors at 0 (not −200); 50 buy is all fresh: 150 (a −200 balance would give 350)
    eq(estimatePrincipal(trades, [], [out]).totalUSD, '150');
  });

  it('US tax withheld on a sale is not money available for the next purchase', () => {
    const trades = [
      tx({ id: 'b1', date: '2025-01-10', type: 'BUY', symbol: 'AAA', units: '1', gross: ['100', '3500'] }),
      tx({ id: 's1', date: '2025-02-10', type: 'SEL', symbol: 'AAA', units: '1', gross: ['100', '3400'], wht: ['10', '340'] }),
      tx({ id: 'b2', date: '2025-03-10', type: 'BUY', symbol: 'BBB', units: '1', gross: ['100', '3300'] }),
    ];
    // proceeds 100 − 10 = 90 cover 90 of the second purchase; 10 is new money: 100 + 10 = 110
    eq(estimatePrincipal(trades, [], []).totalUSD, '110');
  });
});

describe('statement dividends: period windows and duplicates', () => {
  const point = (asOf: string, usd: string, documentId = asOf): StatementPoint => ({
    asOf, dividendsToDateUSD: usd, dividendsToDateTHB: '0', fxBot: '32', documentId,
  });
  const entered = (payDate: string, gross: string, source?: 'STATEMENT'): Dividend => ({
    id: `m${payDate}${source ?? ''}`, symbol: 'KO', payDate, grossUSD: gross, whtUSD: '0', whtRate: '0', netUSD: gross,
    ...(source ? { source } : {}),
  });
  const pts = [point('2024-08-31', '0'), point('2024-09-30', '10'), point('2024-10-31', '30')];

  it('a hand-entered dividend belongs to the period that ends on its date, not the one that starts on it', () => {
    const r = dividendsFromStatements(pts, [entered('2024-09-30', '4')]);
    // period 1 (08-31, 09-30]: 10 − 4 = 6; period 2 (09-30, 10-31]: the dividend of 09-30 is outside → 20
    expect(r.estimates.map((e) => [e.payDate, e.grossUSD])).toEqual([['2024-09-30', '6.00'], ['2024-10-31', '20.00']]);
    eq(r.coveredByManualUSD, '4');
  });

  it('a dividend dated before the period starts is not counted in it', () => {
    const r = dividendsFromStatements(pts, [entered('2024-08-31', '4')]);
    expect(r.estimates.map((e) => e.grossUSD)).toEqual(['10.00', '20.00']);
    eq(r.coveredByManualUSD, '0');
  });

  it('dividends that already came from statements are not "entered by hand"', () => {
    const r = dividendsFromStatements(pts, [entered('2024-09-15', '4', 'STATEMENT')]);
    expect(r.estimates.map((e) => e.grossUSD)).toEqual(['10.00', '20.00']);
  });

  it('two files for the same month count once, the first one wins', () => {
    const r = dividendsFromStatements([point('2024-09-30', '10', 'first'), point('2024-09-30', '99', 'second')], []);
    expect(r.estimates).toHaveLength(1);
    expect(r.estimates[0]).toMatchObject({ grossUSD: '10.00', documentId: 'first' });
  });

  it('the first period has no start date, later ones start at the previous statement', () => {
    const r = dividendsFromStatements(pts.slice(1), []);
    expect(r.estimates.map((e) => e.periodFrom)).toEqual([null, '2024-09-30']);
  });
});

describe('sales report edge cases', () => {
  it('"bought" counts purchases, rewards and exchanges with fees, and skips excluded rows', () => {
    const t = [
      tx({ id: 'b', date: '2025-01-10', type: 'BUY', symbol: 'AAA', units: '1', gross: ['100', '3500'], fee: ['1', '35'] }),
      tx({ id: 'r', date: '2025-01-11', type: 'REW', symbol: 'BBB', units: '1', gross: ['20', '700'] }),
      tx({ id: 'e', date: '2025-01-12', type: 'EXC', symbol: 'CCC', units: '1', gross: ['5', '175'] }),
      tx({ id: 'x', date: '2025-01-13', type: 'BUY', symbol: 'DDD', units: '1', gross: ['500', '17500'], excluded: true }),
    ];
    const r = salesReport({ ledger: runLedger({ transactions: t, method: 'FIFO' }), transactions: t, newMoney: { byYear: [] } });
    eq(r.years[0]!.boughtUSD, '126'); // 101 + 20 + 5
    eq(r.years[0]!.boughtTHB, '4410'); // 3,535 + 700 + 175
  });

  it('a sale partly matched: the unmatched rest adds its proceeds and subtracts the cost given', () => {
    const t = [
      tx({ id: 'b', date: '2025-01-10', type: 'BUY', symbol: 'AAA', units: '1', gross: ['100', '3500'] }),
      tx({ id: 's', date: '2025-02-10', type: 'SEL', symbol: 'AAA', units: '3', gross: ['360', '12240'] }),
    ];
    const ledger = runLedger({ transactions: t, method: 'FIFO' });
    const r = salesReport({ ledger, transactions: t, newMoney: { byYear: [] }, unmatchedCostUSD: { s: '50' } });
    const row = r.rows[0]!;
    // matched 1 unit: 120 − 100 USD, 4,080 − 3,500 THB; unmatched 2 units: 240 USD, 8,160 THB, cost 50 × 34 = 1,700
    eq(row.gainUSD, '210');
    eq(row.gainTHB, '7040'); // 580 + 8,160 − 1,700
    eq(row.units, '3');
  });

  it('rows are ordered by sale date, then symbol', () => {
    const t = [
      tx({ id: 'b1', date: '2025-01-01', type: 'BUY', symbol: 'ZZZ', units: '1', gross: ['10', '350'] }),
      tx({ id: 'b2', date: '2025-01-01', type: 'BUY', symbol: 'AAA', units: '1', gross: ['10', '350'] }),
      tx({ id: 'b3', date: '2025-01-01', type: 'BUY', symbol: 'MMM', units: '1', gross: ['10', '350'] }),
      tx({ id: 's1', date: '2025-03-01', type: 'SEL', symbol: 'ZZZ', units: '1', gross: ['12', '420'] }),
      tx({ id: 's2', date: '2025-03-01', type: 'SEL', symbol: 'AAA', units: '1', gross: ['12', '420'] }),
      tx({ id: 's3', date: '2025-02-01', type: 'SEL', symbol: 'MMM', units: '1', gross: ['12', '420'] }),
    ];
    const r = salesReport({ ledger: runLedger({ transactions: t, method: 'FIFO' }), transactions: t, newMoney: { byYear: [] } });
    expect(r.rows.map((x) => x.symbol)).toEqual(['MMM', 'AAA', 'ZZZ']);
  });
});

describe('optimizer ties and thresholds', () => {
  it('equal marginal rates: the earlier year is filled first', () => {
    const r = waterFill([
      { year: 2026, base: '0', brackets: B },
      { year: 2027, base: '0', brackets: B },
    ], '100');
    expect(r.years.map((y) => y.amount)).toEqual(['100', '0']);
  });

  it('money needed now is reduced by the exempt money, which arrives first', () => {
    const plan = planScenarios({
      years: [{ year: 2026, base: '750000', brackets: B }, { year: 2027, base: '0', brackets: B }],
      targetTHB: '60000', fx: '30', needNowTHB: '40000', exemptUSD: '1000', incomeUSD: '2000', recentIncomeUSD: '0',
    });
    // exempt 30,000, income 60,000 → taxable 30,000; 40,000 needed now − 30,000 exempt = 10,000 must land in year 1,
    // the rest goes to the cheap 2027 (year 1 is at 20%)
    const spread = plan.scenarios.find((s) => s.id === 'SPREAD')!;
    expect(spread.perYear!.map((y) => y.amount)).toEqual(['10000', '20000']);
  });

  it('with nothing taxable, every real strategy costs 0 and the first listed is recommended', () => {
    const plan = planScenarios({
      years: [{ year: 2026, base: '0', brackets: B }],
      targetTHB: '1000', fx: '30', exemptUSD: '100', incomeUSD: '0', recentIncomeUSD: '0',
    });
    expect(plan.recommended).toBe('PRINCIPAL_FIRST');
  });

  it('a dividend is covered by the 15% US credit up to and including a 15% bracket', () => {
    expect(dividendCoveredByCredit('500000', B)).toBe(true); // marginal rate exactly 15%
    expect(dividendCoveredByCredit('750000', B)).toBe(false); // 20%
  });
});

describe('tax model edge cases', () => {
  const base = { dividends: [], taxYears: [], settings: DEFAULT_TAX_SETTINGS, draftTwoYear: false, today: '2026-10-04' };
  const trades = [
    tx({ id: 'b', date: '2025-01-10', type: 'BUY', symbol: 'AAA', units: '1', gross: ['100', '3500'] }),
  ];

  it('residency flag: 180 days is resident, 179 is not, none recorded is unknown', () => {
    const resident = (days?: number) =>
      buildTaxModel({
        ...base, transactions: trades, movements: [],
        taxYears: [{ ...emptyTaxYear(2025), ...(days === undefined ? {} : { residentDays: days }) }],
      }).years.find((y) => y.year === 2025)!.resident;
    expect(resident(180)).toBe(true);
    expect(resident(179)).toBe(false);
    expect(resident()).toBeNull();
  });

  it('recorded transfers without a THB amount are valued at the rate entered', () => {
    const m = buildTaxModel({
      ...base, transactions: trades,
      movements: [{ id: 'in', date: '2025-01-05', kind: 'THB_TO_USD', amountUSD: '500', fx: '35', isRemittanceToThailand: false, source: 'MANUAL' }],
    });
    expect(m.principal).toMatchObject({ source: 'RECORDED', totalUSD: '500', totalTHB: '17500' });
  });

  it('income of the previous year counts as recent for the draft 2-year rule', () => {
    const div: Dividend = { id: 'd', symbol: 'KO', payDate: '2024-06-01', grossUSD: '100', whtUSD: '15', whtRate: '0.15', netUSD: '85' };
    const m = buildTaxModel({ ...base, transactions: trades, movements: [], dividends: [div], taxYears: [emptyTaxYear(2025)] });
    eq(m.balances.DIV, '85');
    eq(m.recentIncomeUSD[2025], '85'); // 2024 is within one year before 2025
  });
});
