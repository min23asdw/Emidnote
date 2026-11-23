import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type EmidDB } from '@/db/dexie';
import {
  deleteDividend,
  deleteMovement,
  readFxByDate,
  readTaxRecords,
  readTaxSettings,
  saveDividend,
  saveMovement,
  saveTaxSettings,
  saveTaxYear,
  saveYearFacts,
  setThaiDividendOption,
  saveThaiDividend,
  deleteThaiDividend,
  TAX_SETTINGS_KEY,
  TaxInputError,
  updateTaxSettings,
} from '@/features/tax/taxStore';
import { DEFAULT_TAX_SETTINGS } from '@/domain/tax/types';

let db: EmidDB;
let n = 0;
beforeEach(async () => {
  db = openDb(`tax-store-${++n}`);
  await db.open();
});
afterEach(async () => {
  await db.delete();
});

describe('tax store', () => {
  it('a restored SPECIFIC_ID cost method is read as FIFO (the ledger gets no lot choices)', async () => {
    await db.kv.put({ key: TAX_SETTINGS_KEY, value: { costMethod: 'SPECIFIC_ID', policy: 'PRO_RATA' } });
    expect(await readTaxSettings(db)).toMatchObject({ costMethod: 'FIFO', policy: 'PRO_RATA' });
  });

  it('settings: defaults, validated patches, malformed record falls back', async () => {
    expect(await readTaxSettings(db)).toEqual(DEFAULT_TAX_SETTINGS);
    await saveTaxSettings(db, { policy: 'PRO_RATA', pre2024USD: '1200.50' });
    expect(await readTaxSettings(db)).toMatchObject({ policy: 'PRO_RATA', pre2024USD: '1200.50' });
    await expect(saveTaxSettings(db, { pre2024USD: '-1' })).rejects.toBeInstanceOf(TaxInputError);
    await expect(saveTaxSettings(db, { pre2024USD: 'abc' })).rejects.toThrow(/pre2024USD/);
    await db.kv.put({ key: TAX_SETTINGS_KEY, value: { policy: 'NOPE' } });
    expect(await readTaxSettings(db)).toEqual(DEFAULT_TAX_SETTINGS);
  });

  it('movements: validated, remittance only for USD→THB, delete drops its manual split', async () => {
    await saveMovement(db, {
      id: 'm1',
      date: '2025-01-02',
      kind: 'THB_TO_USD',
      amountUSD: '100',
      amountTHB: '3400',
      isRemittanceToThailand: true,
      source: 'MANUAL',
      note: '',
    });
    const m1 = await db.cash.get('m1');
    expect(m1).toMatchObject({ isRemittanceToThailand: false });
    expect(m1).not.toHaveProperty('note');
    await expect(
      saveMovement(db, {
        id: 'm2',
        date: '2025-01-02',
        kind: 'USD_TO_THB',
        isRemittanceToThailand: true,
        source: 'MANUAL',
      }),
    ).rejects.toThrow(/amountUSD/);
    await expect(
      saveMovement(db, {
        id: 'm3',
        date: '2025-02-30x',
        kind: 'USD_TO_THB',
        amountUSD: '1',
        isRemittanceToThailand: true,
        source: 'MANUAL',
      }),
    ).rejects.toThrow(/date/);
    await saveMovement(db, {
      id: 'm4',
      date: '2025-03-01',
      kind: 'DEPOSIT_THB',
      amountTHB: '500',
      isRemittanceToThailand: false,
      source: 'MANUAL',
    });
    await saveTaxSettings(db, { manual: { m1: { PRINCIPAL: '10' }, other: { GAIN: '1' } } });
    await deleteMovement(db, 'm1');
    expect(await db.cash.get('m1')).toBeUndefined();
    expect((await readTaxSettings(db)).manual).toEqual({ other: { GAIN: '1' } });
    await deleteMovement(db, 'm4');
    expect(await db.cash.count()).toBe(0);
  });

  it('dividends: net and rate derived, withholding cannot exceed gross', async () => {
    await saveDividend(db, { id: 'd1', symbol: 'ko', payDate: '2025-04-01', grossUSD: '10', whtUSD: '1.5' });
    expect(await db.dividends.get('d1')).toMatchObject({ symbol: 'KO', netUSD: '8.5', whtRate: '0.15' });
    await expect(
      saveDividend(db, { id: 'd2', symbol: 'KO', payDate: '2025-04-01', grossUSD: '1', whtUSD: '2' }),
    ).rejects.toThrow(/whtUSD/);
    await deleteDividend(db, 'd1');
    expect(await db.dividends.count()).toBe(0);
  });

  it('tax years: validated incl. residency days', async () => {
    await saveTaxYear(db, {
      year: 2025,
      residentDays: 200,
      otherIncome: [{ id: 'a', section: '40(1)', amount: '600000', whtPaid: '' }],
      deductions: [{ id: 'b', code: 'SSO', label: 'ประกันสังคม', amount: '9000' }],
    });
    const y = await db.taxYears.get(2025);
    expect(y?.otherIncome[0]).not.toHaveProperty('whtPaid');
    await expect(saveTaxYear(db, { year: 2025, residentDays: 400, otherIncome: [], deductions: [] })).rejects.toThrow(
      /residentDays/,
    );
  });

  it('BOT rates from the fx table', async () => {
    await db.fx.bulkPut([
      { pair: 'USDTHB', date: '2025-01-02', kind: 'BOT_AVG_BUY_TT', rate: '34.1', source: 'user' },
      { pair: 'USDTHB', date: '2025-01-02', kind: 'IMPLIED', rate: '33', source: 'x' },
    ]);
    expect([...(await readFxByDate(db))]).toEqual([['2025-01-02', '34.1']]);
  });

  it('review fixes: one bad settings field falls back alone; bad stored rows are left out and counted', async () => {
    await db.kv.put({
      key: TAX_SETTINGS_KEY,
      value: { policy: 'PRO_RATA', manual: { m: { GAIN: '5' } }, unmatchedCostUSD: { u: 'bad' } },
    });
    expect(await readTaxSettings(db)).toMatchObject({
      policy: 'PRO_RATA',
      manual: { m: { GAIN: '5' } },
      unmatchedCostUSD: {},
    });
    await saveMovement(db, {
      id: 'ok',
      date: '2025-01-02',
      kind: 'USD_TO_THB',
      amountUSD: '1',
      fx: '35',
      isRemittanceToThailand: true,
      source: 'MANUAL',
    });
    await db.cash.put({
      id: 'bad',
      date: '2025-01-03',
      kind: 'USD_TO_THB',
      amountUSD: '1,000',
      isRemittanceToThailand: true,
      source: 'MANUAL',
    });
    await db.dividends.put({
      id: 'd',
      symbol: 'KO',
      payDate: '2025-01-01',
      grossUSD: 'x',
      whtUSD: '0',
      whtRate: '0',
      netUSD: '0',
    });
    await db.taxYears.put({ year: 2025, otherIncome: [], deductions: [], residentDays: -1 });
    const r = await readTaxRecords(db);
    expect(r.movements.map((m) => m.id)).toEqual(['ok']);
    expect(r.dividends).toEqual([]);
    expect(r.taxYears).toEqual([]);
    expect(r.rejected).toBe(3);
  });

  it('audit: dates are real days from 2000 to a year ahead; amounts are capped', async () => {
    const m = (patch: object) => ({
      id: 'x',
      date: '2025-01-02',
      kind: 'THB_TO_USD' as const,
      amountUSD: '1',
      isRemittanceToThailand: false,
      source: 'MANUAL' as const,
      ...patch,
    });
    for (const date of ['2024-02-30', '2099-01-01', '1999-12-31']) {
      await expect(saveMovement(db, m({ date }))).rejects.toMatchObject({ fields: ['date'] });
    }
    await expect(saveMovement(db, m({ amountUSD: '99999999999999999999' }))).rejects.toMatchObject({
      fields: ['amountUSD'],
    });
    await saveMovement(db, m({ date: '2024-02-29', amountUSD: '1000000000000' }));
    expect(await db.cash.count()).toBe(1);
  });

  it('audit: a remittance needs a BOT rate or a THB amount; reads stay lenient', async () => {
    const home = {
      id: 'h',
      date: '2025-01-02',
      kind: 'USD_TO_THB' as const,
      amountUSD: '10',
      isRemittanceToThailand: true,
      source: 'MANUAL' as const,
    };
    await expect(saveMovement(db, home)).rejects.toMatchObject({ fields: ['fx'] });
    await saveMovement(db, { ...home, amountTHB: '340' });
    await saveMovement(db, { ...home, id: 'kept-abroad', isRemittanceToThailand: false });
    await db.cash.put({ ...home, id: 'old' }); // stored before this rule
    expect((await readTaxRecords(db)).movements.map((x) => x.id).sort()).toEqual(['h', 'kept-abroad', 'old']);
  });

  it('audit: field paths name the exact input', async () => {
    await expect(
      saveTaxYear(db, {
        year: 2025,
        otherIncome: [{ id: 'a', section: '40(1)', amount: '1.' }],
        deductions: [{ id: 'b', code: 'USER', label: '', amount: 'x' }],
      }),
    ).rejects.toMatchObject({ fields: ['otherIncome.0.amount', 'deductions.0.amount'] });
  });

  it('audit: settings updates merge inside one transaction, so concurrent saves keep both', async () => {
    await Promise.all([
      updateTaxSettings(db, (s) => ({ manual: { ...s.manual, a: { GAIN: '1' } } })),
      updateTaxSettings(db, (s) => ({ manual: { ...s.manual, b: { PRINCIPAL: '2' } } })),
      saveTaxSettings(db, { policy: 'PRO_RATA' }),
    ]);
    expect(await readTaxSettings(db)).toMatchObject({
      policy: 'PRO_RATA',
      manual: { a: { GAIN: '1' }, b: { PRINCIPAL: '2' } },
    });
  });

  it('audit: a dividend net and rate are recomputed on read, never trusted', async () => {
    await db.dividends.put({
      id: 'd',
      symbol: 'KO',
      payDate: '2025-01-01',
      grossUSD: '100',
      whtUSD: '30',
      whtRate: 'x',
      netUSD: '?',
    });
    const [d] = (await readTaxRecords(db)).dividends;
    expect(d).toMatchObject({ whtRate: '0.3', netUSD: '70' });
  });

  it('audit: one malformed manual entry is dropped alone', async () => {
    await db.kv.put({
      key: TAX_SETTINGS_KEY,
      value: { manual: { ok: { GAIN: '5' }, bad: { GAIN: 'x' } }, unmatchedCostUSD: { u: '3', v: '-1' } },
    });
    expect(await readTaxSettings(db)).toMatchObject({ manual: { ok: { GAIN: '5' } }, unmatchedCostUSD: { u: '3' } });
  });

  it('Thai dividends: symbol upper-cased, positive gross, WHT within gross, valid date and rate', async () => {
    const ok = {
      id: 't1',
      symbol: 'ptt',
      payDate: '2025-05-10',
      grossTHB: '10000',
      whtTHB: '1000',
      creditRate: '20' as const,
    };
    await saveThaiDividend(db, { ...ok, source: 'MANUAL' });
    expect(await db.thaiDividends.get('t1')).toMatchObject({ symbol: 'PTT', grossTHB: '10000', creditRate: '20' });
    const bad = (over: object) => saveThaiDividend(db, { ...ok, source: 'MANUAL', ...over });
    await expect(bad({ grossTHB: '0' })).rejects.toThrow(TaxInputError);
    await expect(bad({ grossTHB: '-5' })).rejects.toThrow(TaxInputError);
    await expect(bad({ whtTHB: '10001' })).rejects.toThrow(/whtTHB/);
    await expect(bad({ payDate: '2025-13-40' })).rejects.toThrow(/payDate/);
    await expect(bad({ creditRate: '99' })).rejects.toThrow(TaxInputError);
    // unpicked rate: reported by name together with the other fields
    await expect(bad({ creditRate: '', grossTHB: '' })).rejects.toMatchObject({
      fields: expect.arrayContaining(['creditRate', 'grossTHB']),
    });
    expect((await readTaxRecords(db)).thaiDividends).toHaveLength(1);
    await saveTaxYear(db, { year: 2025, otherIncome: [], deductions: [], thaiDividendOption: 'INCLUDE' });
    expect((await readTaxRecords(db)).taxYears[0]?.thaiDividendOption).toBe('INCLUDE');
    await deleteThaiDividend(db, 't1');
    expect(await db.thaiDividends.count()).toBe(0);
  });

  it('the year form never undoes the Thai dividend option, and the option keeps the year form figures', async () => {
    // The year form stays mounted (inside <details>) with the record it opened with, so its auto-save carries an old
    // thaiDividendOption: the stored one must win.
    const opened = { year: 2025, otherIncome: [], deductions: [] };
    await setThaiDividendOption(db, 2025, 'INCLUDE');
    await saveYearFacts(db, { ...opened, residentDays: 200 });
    expect(await db.taxYears.get(2025)).toMatchObject({ residentDays: 200, thaiDividendOption: 'INCLUDE' });
    // ...and an old copy that says FINAL doesn't either
    await saveYearFacts(db, { ...opened, residentDays: 201, thaiDividendOption: 'FINAL' });
    expect(await db.taxYears.get(2025)).toMatchObject({ residentDays: 201, thaiDividendOption: 'INCLUDE' });
    // Choosing the option only touches the option.
    await setThaiDividendOption(db, 2025, 'FINAL');
    expect(await db.taxYears.get(2025)).toMatchObject({ residentDays: 201, thaiDividendOption: 'FINAL' });
    // A year with no record yet gets one with just the option.
    await setThaiDividendOption(db, 2026, 'INCLUDE');
    expect(await db.taxYears.get(2026)).toEqual({
      year: 2026,
      otherIncome: [],
      deductions: [],
      thaiDividendOption: 'INCLUDE',
    });
  });
});
