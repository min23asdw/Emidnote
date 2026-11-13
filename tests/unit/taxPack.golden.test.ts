import { describe, expect, it } from 'vitest';
import Decimal from 'decimal.js';
import ExcelJS from 'exceljs';
import { packT } from '@/export/taxPack/i18n';
import { buildTaxPackWorkbook } from '@/export/taxPack/xlsx';
import { buildTaxPack } from '@/export/taxPack/build';
import { buildTaxModel } from '@/domain/tax/model';
import { DEFAULT_TAX_SETTINGS, type CashMovement } from '@/domain/tax/types';
import {
  PACK_DIVIDENDS,
  PACK_DOCUMENTS,
  PACK_MOVEMENTS,
  PACK_TAX_YEARS,
  PACK_TRANSACTIONS_HASHED,
  samplePack,
} from './taxPack.fixture';

/**
 * Hand-derived figures for the synthetic investor of taxPack.fixture.ts. Nothing here is read back from the code
 * under test, so a wrong rule or a dropped row changes a literal and fails.
 *
 * Fixture facts: 2025 salary 900,000 (WHT 30,000), SSO 9,000. 2025 trades k = 0..119: k%3 === 0 → SELL 1.25 units for
 * 187.50 USD (6,262.50 THB) with 0.10 USD fee; otherwise BUY 0.5 units for 60.25 USD (2,048.50 THB) + 0.10 fee.
 * Transfers: 2024-01-05 9,000 USD in at 35; 2025-06-30 3,000 USD home at 33.5; 2025-12-20 2,500 USD home at 32.1.
 */
describe('tax pack golden figures (2025)', () => {
  const { pack } = samplePack();
  const line = (k: string) => pack.pnd90.find((l) => l.key === k)!.amount;

  it('ภ.ง.ด.90 lines', () => {
    expect(line('remitted')).toBe('180750'); // 3,000 × 33.5 + 2,500 × 32.1 = 100,500 + 80,250
    expect(line('principal')).toBe('180750'); // 9,000 USD of principal covers everything: no taxable income
    expect(line('gain')).toBe('0');
    expect(line('assessable')).toBe('900000');
    expect(line('expenses')).toBe('100000'); // 50% of 900,000 capped at 100,000
    expect(line('deductions')).toBe('69000'); // 60,000 personal + 9,000 SSO
    expect(line('net')).toBe('731000');
    // 150k-300k 5% = 7,500; 300k-500k 10% = 20,000; 500k-731k 15% of 231,000 = 34,650
    expect(line('tax')).toBe('62150');
    expect(line('whtPaid')).toBe('30000');
    expect(line('payable')).toBe('32150'); // 62,150 - 30,000
  });

  it('flow: sources and uses in USD', () => {
    const v = (rows: { key: string; usd: string }[], k: string) => rows.find((r) => r.key === k)!.usd;
    expect(v(pack.flow.uses, 'bought')).toBe('4828'); // 80 buys × (60.25 + 0.10)
    expect(v(pack.flow.uses, 'remitted')).toBe('5500');
    expect(v(pack.flow.uses, 'keptAbroad')).toBe('0');
    expect(v(pack.flow.sources, 'proceeds')).toBe('7496'); // 40 sells × (187.50 - 0.10)
    expect(v(pack.flow.sources, 'dividends')).toBe('55.25'); // 21.25 + 34.00 net
    expect(v(pack.flow.sources, 'balanceUsed')).toBe('2776.75'); // 4,828 + 5,500 - 7,496 - 55.25
    expect(pack.flow.remittedSplit.find((s) => s.key === 'principal')!.thb).toBe('180750');
  });

  it('allocation, FX, cash flow and dividend rows', () => {
    expect(pack.allocations.map((a) => [a.movementId, a.kind, a.usd, a.thb, a.taxable])).toEqual([
      ['home-1', 'PRINCIPAL', '3000', '100500', false],
      ['home-2', 'PRINCIPAL', '2500', '80250', false],
    ]);
    expect(pack.fx.map((f) => [f.date, f.rate, f.source])).toEqual([
      ['2025-06-30', '33.5', 'MOVEMENT'],
      ['2025-12-20', '32.1', 'MOVEMENT'],
    ]);
    expect(pack.cashFlows.map((c) => [c.date, c.usd, c.fx])).toEqual([
      ['2025-06-30', '3000', '33.5000'],
      ['2025-12-20', '2500', '32.1000'],
    ]);
    expect(pack.dividends.map((d) => [d.symbol, d.grossUSD, d.whtUSD, d.netUSD])).toEqual([
      ['AAPL', '25.00', '3.75', '21.25'],
      ['MSFT', '40.00', '6.00', '34.00'],
    ]);
    expect(pack.ftc).toMatchObject({ creditTHB: '0', limitTHB: '0', thaiTaxTHB: '62150' });
    expect(pack.warnings).toEqual([]);
  });

  it('sales: 40 sales of 1.25 units bought at 100 USD / 35 THB per unit', () => {
    expect(pack.sales).toHaveLength(40);
    const total = (f: (s: (typeof pack.sales)[number]) => string) =>
      pack.sales.reduce((s, r) => s.plus(f(r)), new Decimal(0)).toNumber();
    expect(total((s) => s.costUSD)).toBe(5000);
    expect(total((s) => s.proceedsUSD)).toBe(7496);
    expect(total((s) => s.gainUSD)).toBe(2496);
    expect(total((s) => s.gainTHB)).toBe(75364); // 40 × (6,262.50 - 3.40) - 175,000
  });
});

describe('tax pack flow with a deposit and money kept abroad', () => {
  it('counts a USD deposit as a source and a transfer that stays abroad as a use', () => {
    const extra: CashMovement[] = [
      { id: 'dep', date: '2025-03-01', kind: 'DEPOSIT_USD', amountUSD: '100', isRemittanceToThailand: false, source: 'MANUAL' },
      { id: 'kept', date: '2025-08-01', kind: 'USD_TO_THB', amountUSD: '50', fx: '34', isRemittanceToThailand: false, source: 'MANUAL' },
    ];
    const model = buildTaxModel({
      transactions: PACK_TRANSACTIONS_HASHED,
      movements: [...PACK_MOVEMENTS, ...extra],
      dividends: PACK_DIVIDENDS,
      taxYears: PACK_TAX_YEARS,
      settings: DEFAULT_TAX_SETTINGS,
      draftTwoYear: false,
      today: '2026-03-01',
    });
    const { flow } = buildTaxPack({
      model,
      meta: { year: 2025, createdAt: '2026-03-01T03:00:00.000Z' },
      settings: DEFAULT_TAX_SETTINGS,
      draftTwoYear: false,
      transactions: PACK_TRANSACTIONS_HASHED,
      documents: PACK_DOCUMENTS,
    });
    const v = (rows: { key: string; usd: string }[], k: string) => rows.find((r) => r.key === k)!.usd;
    expect(v(flow.sources, 'principal')).toBe('100');
    expect(v(flow.uses, 'keptAbroad')).toBe('50');
    expect(v(flow.uses, 'remitted')).toBe('5500');
    // 100 + 7,496 + 55.25 − 4,828 − 5,500 − 50 = −2,726.75 → that much came from the balance
    expect(v(flow.sources, 'balanceUsed')).toBe('2726.75');
    expect(v(flow.uses, 'balanceAdded')).toBe('0');
  });
});

describe('tax pack workbook cell contents', () => {
  it('holds the golden numbers as real numbers in the right sheets', async () => {
    const { pack } = samplePack();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await buildTaxPackWorkbook(pack, await packT()));
    const cell = (sheet: string, addr: string) => wb.getWorksheet(sheet)!.getCell(addr).value;

    // Tax_2568: rows follow pnd90 key order, header in row 1 (remitted is first, payable is 17th).
    expect(cell('Tax_2568', 'B2')).toBe(180750);
    expect(cell('Tax_2568', 'B14')).toBe(62150); // tax = 13th key → row 14
    expect(cell('Tax_2568', 'B18')).toBe(32150); // payable = 17th key → row 18

    expect(wb.getWorksheet('CashFlows')!.rowCount).toBe(3);
    expect(cell('CashFlows', 'C2')).toBe(3000);
    expect(cell('CashFlows', 'E2')).toBe(33.5);
    expect(cell('CashFlows', 'C3')).toBe(2500);
    expect(cell('CashFlows', 'E3')).toBe(32.1);

    expect(wb.getWorksheet('Remittance_Allocation')!.rowCount).toBe(3);
    expect(cell('Remittance_Allocation', 'H2')).toBe(3000);
    expect(cell('Remittance_Allocation', 'I2')).toBe(100500);
    expect(cell('Remittance_Allocation', 'I3')).toBe(80250);

    const div = wb.getWorksheet('Dividends')!;
    expect(div.rowCount).toBe(3);
    expect([div.getCell('C2').value, div.getCell('D2').value, div.getCell('E2').value]).toEqual([25, 3.75, 21.25]);
    expect([div.getCell('C3').value, div.getCell('D3').value, div.getCell('E3').value]).toEqual([40, 6, 34]);

    expect(wb.getWorksheet('Sales')!.rowCount).toBe(41);
    expect(wb.getWorksheet('Sale_Lots')!.rowCount).toBe(41);
    expect(wb.getWorksheet('FX')!.rowCount).toBe(3);
    expect(cell('FX', 'B2')).toBe(33.5);
  });
});
