import { describe, expect, it } from 'vitest';
import Decimal from 'decimal.js';
import { taxTable } from '@/domain/tax/brackets';
import { computeTax, NO_FOREIGN } from '@/domain/tax/income';
import type { TaxYearResult } from '@/domain/tax/model';
import { PND90_KEYS, pnd90Lines } from '@/domain/tax/pnd90';

/** The ภ.ง.ด.90 lines show the user's own income from step 1, so the tax line can be traced (user feedback). */
describe('pnd90Lines', () => {
  const { table } = taxTable(2025);
  const main = computeTax({
    table,
    otherIncome: [{ id: 's', section: '40(1)', amount: '600000', whtPaid: '15000' }],
    deductions: [{ id: 'd', code: 'SSO', label: 'ประกันสังคม', amount: '9000' }],
    foreign: NO_FOREIGN,
  });
  const lines = pnd90Lines({ main, foreign: undefined } as unknown as TaxYearResult);
  const at = (k: string) => new Decimal(lines.find((l) => l.key === k)!.amount);

  it('lists every key once, in order', () => {
    expect(lines.map((l) => l.key)).toEqual([...PND90_KEYS].filter((k) => !k.startsWith('thai'))); // Thai lines show only with INCLUDE
  });

  it('carries other income, expenses, deductions, net, tax, Thai WHT and payable', () => {
    expect(at('other').eq(600000)).toBe(true);
    expect(at('assessable').eq(600000)).toBe(true);
    expect(at('expenses').eq(100000)).toBe(true);
    expect(at('deductions').eq(69000)).toBe(true);
    expect(at('net').eq(431000)).toBe(true);
    expect(at('tax').eq(20600)).toBe(true);
    expect(at('whtPaid').eq(15000)).toBe(true);
    expect(at('payable').eq(5600)).toBe(true);
    // the chain adds up: tax − credit − Thai WHT = payable
    expect(at('tax').minus(at('credit')).minus(at('whtPaid')).eq(at('payable'))).toBe(true);
  });

  it('shows zero foreign lines when nothing came from abroad', () => {
    for (const k of ['remitted', 'principal', 'pre2024', 'exempt', 'usTax']) expect(at(k).isZero(), k).toBe(true);
  });
});
