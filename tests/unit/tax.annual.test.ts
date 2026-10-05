import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type EmidDB } from '@/db/dexie';
import { compareAnnual } from '@/domain/tax/annualSummary';
import type { CashMovement, Dividend } from '@/domain/tax/types';
import { ANNUAL_KEY, deleteAnnualSummary, readAnnualSummaries, saveAnnualSummary } from '@/features/tax/annualStore';
import { TaxInputError } from '@/features/tax/taxStore';

const move = (p: Partial<CashMovement> & Pick<CashMovement, 'date' | 'kind'>): CashMovement => ({
  id: `${p.date}-${p.kind}-${p.amountUSD}`,
  isRemittanceToThailand: false,
  source: 'MANUAL',
  ...p,
});
const div = (payDate: string, grossUSD: string, whtUSD: string, source?: Dividend['source']): Dividend => ({
  id: `${payDate}-${grossUSD}`,
  symbol: 'X',
  payDate,
  grossUSD,
  whtUSD,
  whtRate: '0.15',
  netUSD: '0',
  ...(source ? { source } : {}),
});

const MOVES: CashMovement[] = [
  move({ date: '2025-01-10', kind: 'THB_TO_USD', amountUSD: '1000', amountTHB: '34000' }),
  move({ date: '2025-06-10', kind: 'DEPOSIT_USD', amountUSD: '50' }),
  move({ date: '2025-07-01', kind: 'USD_TO_THB', amountUSD: '300', amountTHB: '10200', isRemittanceToThailand: true }),
  // kept abroad: not brought in
  move({ date: '2025-08-01', kind: 'USD_TO_THB', amountUSD: '99', amountTHB: '3300' }),
  // another year, and the principal estimate: never counted
  move({ date: '2024-12-31', kind: 'THB_TO_USD', amountUSD: '7', amountTHB: '240' }),
  move({ date: '2025-02-01', kind: 'DEPOSIT_USD', amountUSD: '5000', source: 'ESTIMATE' }),
];
const DIVS = [
  div('2025-03-01', '10', '1.5'),
  div('2025-09-30', '4.00', '0.60', 'STATEMENT'),
  div('2026-01-02', '9', '1'),
];

describe('compareAnnual (spec §4.8: reconcile with Dime’s annual summary)', () => {
  it('sums the year’s records per line and flags each difference', () => {
    const c = compareAnnual(
      2025,
      {
        year: 2025,
        sentOutUSD: '1050.00',
        sentOutTHB: '34000.80', // within 1 baht: rounding
        broughtInUSD: '400',
        broughtInTHB: '10000',
        dividendGrossUSD: '14',
      },
      MOVES,
      DIVS,
    );
    const by = Object.fromEntries(c.lines.map((l) => [l.field, l]));
    expect(by.sentOutUSD).toMatchObject({ records: '1050', status: 'match', count: 2, diff: '0' });
    expect(by.sentOutTHB).toMatchObject({ records: '34000', status: 'match', diff: '0.8' });
    expect(by.broughtInUSD).toMatchObject({ records: '300', status: 'dimeMore', diff: '100', count: 1 });
    expect(by.broughtInTHB).toMatchObject({ records: '10200', status: 'recordsMore', diff: '-200' });
    expect(by.dividendGrossUSD).toMatchObject({ records: '14', status: 'match', count: 2 });
    expect(by.dividendWhtUSD).toMatchObject({ records: '2.1', status: 'notEntered' });
    expect(by.dividendWhtUSD).not.toHaveProperty('diff');
    expect(c.dividendsEstimated).toBe(true);
  });

  it('a USD difference of one cent is rounding, two cents is not', () => {
    const one = compareAnnual(2025, { year: 2025, sentOutUSD: '1050.01' }, MOVES, []);
    const two = compareAnnual(2025, { year: 2025, sentOutUSD: '1049.98' }, MOVES, []);
    expect(one.lines[0]!.status).toBe('match');
    expect(two.lines[0]!.status).toBe('recordsMore');
  });

  it('with nothing entered every line is “not entered”, and records still show', () => {
    const c = compareAnnual(2026, undefined, MOVES, DIVS);
    expect(c.lines.every((l) => l.status === 'notEntered')).toBe(true);
    expect(c.lines.find((l) => l.field === 'dividendGrossUSD')!.records).toBe('9');
    expect(c.dividendsEstimated).toBe(false);
  });
});

let db: EmidDB;
let n = 0;
beforeEach(async () => {
  db = openDb(`tax-annual-${++n}`);
  await db.open();
});
afterEach(async () => {
  await db.delete();
});

describe('annual summary store', () => {
  it('saves per year, leaves empty fields out, validates, deletes', async () => {
    expect(await readAnnualSummaries(db)).toEqual({});
    await saveAnnualSummary(db, { year: 2025, sentOutUSD: '1000', sentOutTHB: '', note: '' });
    await saveAnnualSummary(db, { year: 2024, dividendGrossUSD: '3' });
    await saveAnnualSummary(db, { year: 2025, sentOutUSD: '1100' });
    expect(await readAnnualSummaries(db)).toEqual({
      2024: { year: 2024, dividendGrossUSD: '3' },
      2025: { year: 2025, sentOutUSD: '1100' },
    });
    await expect(saveAnnualSummary(db, { year: 2025, sentOutUSD: '-1' })).rejects.toBeInstanceOf(TaxInputError);
    await deleteAnnualSummary(db, 2024);
    expect(Object.keys(await readAnnualSummaries(db))).toEqual(['2025']);
  });

  it('drops a malformed stored entry on its own', async () => {
    await db.kv.put({ key: ANNUAL_KEY, value: [{ year: 2025, sentOutUSD: 'x' }, { year: 2024 }] });
    expect(await readAnnualSummaries(db)).toEqual({ 2024: { year: 2024 } });
    await db.kv.put({ key: ANNUAL_KEY, value: 'garbage' });
    expect(await readAnnualSummaries(db)).toEqual({});
  });
});
