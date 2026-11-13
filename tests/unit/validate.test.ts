import { describe, expect, it } from 'vitest';
import { validateParse } from '@/parsers/validate';
import type { ParseResult, ParsedTransaction } from '@/parsers/types';
import { fortyRows, single, selWhtRew } from '../fixtures/cases';
import { parseSpec } from './helpers';

const rulesOf = (r: ParseResult): string[] => validateParse(r).map((i) => `${i.rule}:${i.level}`);
const withRow = (r: ParseResult, i: number, patch: Partial<ParsedTransaction>): ParseResult => ({
  ...r,
  rows: r.rows.map((x, n) => (n === i ? { ...x, ...patch } : x)),
});

describe('validateParse (spec §4.5)', () => {
  it('passes clean documents', async () => {
    for (const spec of [single, fortyRows, selWhtRew]) expect(rulesOf(await parseSpec(spec))).toEqual([]);
  });

  it('V1 warns when gross is outside units × price ± (units × 0.005 + 0.01)', async () => {
    const r = await parseSpec(single); // 0.25 units: tolerance 0.01125
    expect(rulesOf(withRow(r, 0, { unitPrice: '200.15' }))).toEqual([]); // 50.0375 vs gross 50.03: 0.0075 off
    expect(rulesOf(withRow(r, 0, { unitPrice: '201.00' }))).toContain('V1:WARN');
    expect(rulesOf(withRow(r, 0, { unitPrice: '200.20' }))).toContain('V1:WARN'); // 0.0175 off, just past 0.01125
    expect(rulesOf(withRow(r, 0, { unitPrice: '199.90' }))).toContain('V1:WARN'); // below as well as above
  });

  it('V2 errors when total ≠ gross ± fee ± WHT beyond 0.01, per currency', async () => {
    const r = await parseSpec(single);
    const tx = r.rows[0]!;
    const bumped = (s: string, by: number) => (Number(s) + by).toFixed(2);
    expect(rulesOf(withRow(r, 0, { total: { ...tx.total, thb: bumped(tx.total.thb!, 0.01) } }))).not.toContain(
      'V2:ERROR',
    );
    expect(rulesOf(withRow(r, 0, { total: { ...tx.total, thb: bumped(tx.total.thb!, 0.02) } }))).toContain('V2:ERROR');
    expect(rulesOf(withRow(r, 0, { total: { ...tx.total, ccy: bumped(tx.total.ccy, 0.02) } }))).toContain('V2:ERROR');
  });

  it('V2 subtracts fee and WHT for SEL', async () => {
    const r = await parseSpec(selWhtRew);
    const sel = r.rows[2]!;
    expect(sel.type).toBe('SEL');
    const asBuy = withRow(r, 2, { type: 'BUY' });
    expect(rulesOf(asBuy)).toContain('V2:ERROR');
  });

  it('V3 compares Total Buy with BUY rows only (REW excluded); V3b with SEL rows', async () => {
    const r = await parseSpec(selWhtRew);
    expect(rulesOf({ ...r, summary: { ...r.summary, totalBuyTHB: '1.00' } })).toContain('V3:ERROR');
    expect(rulesOf({ ...r, summary: { ...r.summary, totalSellTHB: '1.00' } })).toContain('V3b:ERROR');
  });

  it('V3 allows a cent per row and no more', async () => {
    const r = await parseSpec(fortyRows);
    const buys = r.rows.filter((x) => x.type === 'BUY');
    const sum = buys.reduce((a, x) => a + Math.round(Number(x.total.thb) * 100), 0);
    const printed = (d: number) => ({ ...r, summary: { ...r.summary, totalBuyTHB: ((sum + d) / 100).toFixed(2) } });
    expect(rulesOf(printed(buys.length))).not.toContain('V3:ERROR');
    expect(rulesOf(printed(buys.length + 1))).toContain('V3:ERROR');
    expect(rulesOf(printed(-(buys.length + 1)))).toContain('V3:ERROR');
  });

  it('V2 also covers REW rows (fee added)', async () => {
    const r = await parseSpec(selWhtRew);
    expect(r.rows[0]!.type).toBe('REW');
    const fee = { ...r.rows[0]!.feeInclVat, ccy: '1.00' };
    expect(rulesOf(withRow(r, 0, { feeInclVat: fee }))).toContain('V2:ERROR');
  });

  it('V6 flags a settlement date that is the day before the trade date', async () => {
    const r = await parseSpec(single);
    expect(rulesOf(withRow(r, 0, { settlementDate: '2025-05-29' }))).toEqual(['V6:WARN']);
  });

  it('V4 tolerance grows with the number of rows', async () => {
    const r = await parseSpec(fortyRows); // 40 rows → tolerance 0.22
    const fee = r.summary!.totalFeeAfterDiscountExVatTHB!;
    const shift = (d: number) => ({
      ...r,
      summary: { ...r.summary, totalFeeAfterDiscountExVatTHB: (Number(fee) + d).toFixed(2) },
    });
    expect(rulesOf(shift(0.2))).toEqual([]);
    expect(rulesOf(shift(0.25))).toContain('V4:WARN');
  });

  it('V5 warns when implied FX is more than 0.5% from the BOT note (offshore only)', async () => {
    const r = await parseSpec(single);
    expect(rulesOf({ ...r, fxNote: { ...r.fxNote!, rate: '32.70' } })).toEqual([]);
    expect(rulesOf({ ...r, fxNote: { ...r.fxNote!, rate: '31.00' } })).toContain('V5:WARN');
    expect(rulesOf({ ...r, fxNote: { ...r.fxNote!, rate: '32.60' } })).toContain('V5:WARN'); // 0.74% off
    expect(rulesOf({ ...r, fxNote: { ...r.fxNote!, rate: '33.10' } })).toContain('V5:WARN'); // other direction
    expect(rulesOf({ ...r, fxNote: undefined })).toEqual([]); // no BOT note, nothing to compare
  });

  it('V6 warns on settlement before trade date or beyond T+5 business days', async () => {
    const r = await parseSpec(single); // trade 2025-05-30 (Fri)
    expect(rulesOf(withRow(r, 0, { settlementDate: '2025-05-29' }))).toContain('V6:WARN');
    expect(rulesOf(withRow(r, 0, { settlementDate: '2025-06-06' }))).toEqual([]); // T+5
    expect(rulesOf(withRow(r, 0, { settlementDate: '2025-06-09' }))).toContain('V6:WARN'); // T+6
  });

  it('V8 errors when no row was parsed', async () => {
    const r = await parseSpec(single);
    expect(rulesOf({ ...r, rows: [] })).toContain('V8:ERROR');
  });
});
