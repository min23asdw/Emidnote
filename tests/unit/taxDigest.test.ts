import { describe, expect, it } from 'vitest';
import { buildTaxModel } from '@/domain/tax/model';
import { DEFAULT_TAX_SETTINGS, type CashMovement, type TaxYear } from '@/domain/tax/types';
import { digestTax } from '@/features/dashboard/taxDigest';
import { tx } from './domain.helpers';

const movement = (id: string, date: string, kind: CashMovement['kind'], usd: string, fx: string, remit = false) => ({
  id,
  date,
  kind,
  amountUSD: usd,
  amountTHB: String(Number(usd) * Number(fx)),
  fx,
  isRemittanceToThailand: remit,
  source: 'MANUAL' as const,
});

// A salary that already fills the low brackets, so foreign income brought in is taxed.
const salaryYear = (year: number): TaxYear => ({
  year,
  otherIncome: [{ id: 's', section: '40(1)', amount: '1200000' }],
  deductions: [],
});

function model(remitUSD: string) {
  return buildTaxModel({
    transactions: [
      tx({ date: '2024-02-01', type: 'BUY', units: '10', gross: ['1000.00', '35000.00'] }),
      tx({ date: '2025-02-01', type: 'SEL', units: '10', gross: ['3000.00', '105000.00'] }),
    ],
    movements: [
      movement('in', '2024-01-15', 'THB_TO_USD', '1000', '35'),
      movement('out', '2025-06-01', 'USD_TO_THB', remitUSD, '34', true),
    ],
    dividends: [],
    taxYears: [salaryYear(2025), salaryYear(2026)],
    settings: { ...DEFAULT_TAX_SETTINGS, policy: 'PRINCIPAL_FIRST' },
    draftTwoYear: false,
    today: '2026-03-01',
  });
}

describe('tax digest for the Dashboard', () => {
  const m = model('1500');
  const d = digestTax(m, '2026-03-01');

  it('lists what each remittance drew from, by pool, at the remittance-day value', () => {
    expect(d.remits.map((r) => [r.date, r.kind, r.usd])).toEqual([
      ['2025-06-01', 'PRINCIPAL', 1000],
      ['2025-06-01', 'GAIN', 500],
    ]);
    expect(d.remits[1]!.thb).toBeCloseTo(500 * 34);
  });

  it('per year: the Thai tax the foreign income added, after the foreign tax credit, and that year’s rate', () => {
    const y = d.years.find((x) => x.year === 2025)!;
    const r = m.years.find((x) => x.year === 2025)!;
    expect(y.thaiTaxTHB).toBeCloseTo(Math.max(0, Number(r.main.foreignDeltaTax) - Number(r.main.ftc.credit)));
    expect(y.thaiTaxTHB).toBeGreaterThan(0);
    expect(y.fx).toBeCloseTo(34);
  });

  it('what is still abroad, and the tax if every remaining gain came home now (planner, principal first)', () => {
    expect(d.abroadUSD).toEqual({ exempt: 0, income: 1500 });
    expect(d.fx).toBeCloseTo(34);
    // 1,500 USD of gain at 34 = 51,000 THB on top of a 1.2M salary: taxed at 20–25%.
    expect(d.latentTaxTHB!).toBeGreaterThan(51_000 * 0.15);
    expect(d.latentTaxTHB!).toBeLessThan(51_000 * 0.3);
  });

  it('nothing left abroad: no latent tax', () => {
    const all = digestTax(model('3000'), '2026-03-01');
    expect(all.abroadUSD.income).toBe(0);
    expect(all.latentTaxTHB).toBe(0);
  });
});
