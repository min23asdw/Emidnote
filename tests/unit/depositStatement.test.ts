import { describe, expect, it } from 'vitest';
import { extractPages } from '@/pdf/extract';
import { parseDocument } from '@/parsers';
import { toSourceDocument } from '@/db/repository';
import { buildReviewItems } from '@/review/items';
import { readDepositStatement, rowKind } from '@/parsers/kkp/depositStatement';
import { movementsFromDeposits, tradeRates, type DepositInput } from '@/domain/tax/depositStatements';
import { buildTaxModel } from '@/domain/tax/model';
import { DEFAULT_TAX_SETTINGS, type CashMovement } from '@/domain/tax/types';
import type { DepositStatement, RawPage } from '@/domain/types';
import { buildKkpStatement, fcdStatement, saveStatement, type KkpSpec } from '../fixtures/kkpFixture';
import { tx } from './domain.helpers';
import { pdfjs } from './helpers';

const PASSWORD = '30041991'; // Dime's own documented example, not a real person's

async function pagesOf(spec: KkpSpec, password?: string): Promise<RawPage[]> {
  const bytes = await buildKkpStatement(spec, password ? { password } : {});
  return (await extractPages(await pdfjs(), bytes, password ? { password } : {})).pages;
}

async function depositOf(spec: KkpSpec): Promise<DepositStatement> {
  const r = parseDocument(await pagesOf(spec));
  if (r.kind === 'unknown' || !r.result.deposit) throw new Error('not read');
  return r.result.deposit;
}

describe('KKP deposit statement parser (M9)', () => {
  it('reads an encrypted Dime! Save statement: header, wrapped descriptions, debit/credit from the balance', async () => {
    const r = parseDocument(await pagesOf(saveStatement, PASSWORD));
    expect(r.kind).toBe('unsupported');
    if (r.kind === 'unknown') return;
    expect(r.result.docType).toBe('DEPOSIT_STATEMENT');
    expect(r.result.issues).toEqual([]);
    const d = r.result.deposit!;
    expect(d).toMatchObject({
      product: 'SAVE',
      currency: 'THB',
      accountNoMasked: 'xxxxxx1111',
      from: '2025-01-01',
      to: '2025-03-31',
      openingBalance: '0.50',
      closingBalance: '1.50',
    });
    expect(d.rows.map((x) => [x.date, x.kind, x.amount, x.balance, x.channel])).toEqual([
      ['2025-01-06', 'TRANSFER_IN_OTHER_BANK', '5000.00', '5000.50', 'PROMPTPAY'],
      ['2025-01-06', 'TRANSFER_OUT', '-3400.00', '1600.50', 'KKAPI'],
      ['2025-01-06', 'TRANSFER_OUT', '-1599.00', '1.50', 'KKAPI'],
      ['2025-02-01', 'TRANSFER_IN_OTHER_BANK', '3400.00', '3401.50', 'PROMPTPAY'],
      ['2025-02-01', 'TRANSFER_OUT', '-3400.00', '1.50', 'DIME'],
      ['2025-03-31', 'INTEREST', '0.25', '1.75', 'DD4400'],
      ['2025-03-31', 'BILL_PAYMENT', '-0.25', '1.50', 'DIME'],
    ]);
    // the holder's name is not kept anywhere
    expect(JSON.stringify(r.result)).not.toContain('TEST FIXTURE');
  });

  it('reads the FCD statement and a table split over pages', async () => {
    const one = await depositOf(fcdStatement);
    expect(one).toMatchObject({ product: 'FCD', currency: 'USD', closingBalance: '0.00' });
    const paged = await depositOf({ ...saveStatement, perPage: 3 });
    expect(paged.rows).toEqual(
      (await depositOf(saveStatement)).rows.map((r, i) => ({
        ...r,
        page: Math.floor((i + 1) / 3) + 1 /* + the Balance Forward row */,
      })),
    );
  });

  it('reports a broken running balance, a missing end and a header that disagrees', async () => {
    const bad: KkpSpec = {
      ...saveStatement,
      outstanding: '9.99',
      rows: saveStatement.rows.map((r, i) => (i === 2 ? { ...r, balance: '1,600.00' } : r)),
    };
    const r = parseDocument(await pagesOf(bad));
    if (r.kind === 'unknown') throw new Error('not read');
    expect(r.result.issues.map((i) => i.rule)).toEqual(['V2', 'V2', 'V3']);
    const pages = await pagesOf(saveStatement);
    const cut = pages.map((p) => ({ ...p, items: p.items.filter((i) => !/END OF STATEMENT/.test(i.str)) }));
    expect(readDepositStatement(cut).issues.map((i) => i.rule)).toEqual(['P3']);
    expect(readDepositStatement([{ page: 1, items: [] }]).issues[0]).toMatchObject({ rule: 'P1', level: 'ERROR' });
  });

  it('knows the Thai descriptions, with SARA AM printed in two parts', () => {
    expect(rowKind('รับเงินโอนจากต่าง ธนาคาร')).toBe('TRANSFER_IN_OTHER_BANK');
    expect(rowKind('รับเงินโอน')).toBe('TRANSFER_IN');
    expect(rowKind('โอนเงิน')).toBe('TRANSFER_OUT');
    expect(rowKind('ดอกเบี้ย')).toBe('INTEREST');
    expect(rowKind('ชําระเงิน')).toBe('BILL_PAYMENT');
    expect(rowKind('ถอนเงิน/ชําระเงิน')).toBe('WITHDRAWAL_PURCHASE');
    expect(rowKind('Withdrawal/Purchase')).toBe('WITHDRAWAL_PURCHASE');
    expect(rowKind('Cheque deposit')).toBe('OTHER');
  });
});

describe('a deposit statement as a stored document (M9)', () => {
  const meta = { fileName: 'KKP_STATEMENT.pdf', fileSize: 1, importBatchId: 'b', importedAt: '2026-10-05T00:00:00Z' };

  it('is kept beside the ledger, carries its rows, and needs nothing from Review when it reads cleanly', async () => {
    const doc = toSourceDocument('s1', true, parseDocument(await pagesOf(saveStatement)), meta);
    expect(doc).toMatchObject({ docType: 'DEPOSIT_STATEMENT', parseStatus: 'unsupported', status: 'OK' });
    expect(doc.deposit?.rows).toHaveLength(7);
    expect(doc.parsedRows).toEqual([]);
    expect(buildReviewItems({ docs: [doc], transactions: [], cancellations: [] })).toEqual([]);
  });

  it('a statement whose balance does not add up is marked WARN', async () => {
    const bad = { ...saveStatement, rows: saveStatement.rows.map((r, i) => (i === 2 ? { ...r, balance: '1.00' } : r)) };
    expect(toSourceDocument('s2', true, parseDocument(await pagesOf(bad)), meta).status).toBe('WARN');
  });
});

describe('cash movements from deposit statements (M9)', () => {
  // A trade on the day after the top-up gives its rate: 340 THB / 10 USD = 34.
  const trades = [tx({ date: '2025-01-07', type: 'BUY', units: '1', gross: ['10.00', '340.00'] })];
  const inputs = async (): Promise<DepositInput[]> => [
    { documentId: 'save', deposit: await depositOf(saveStatement) },
    { documentId: 'fcd', deposit: await depositOf(fcdStatement) },
  ];

  it('maps each row to what it means for tax', async () => {
    const { movements, report } = movementsFromDeposits(await inputs(), trades);
    const pick = (m: CashMovement) => [m.date, m.kind, m.amountUSD, m.amountTHB, m.isRemittanceToThailand];
    expect(movements.map(pick)).toEqual([
      // two KKAPI top-ups on one day: one movement, USD at the next trade's rate
      ['2025-01-06', 'THB_TO_USD', '147.03', '4999.00', false],
      // FCD → Dime USD, priced at the Save → FCD exchange (3,400 THB for 100 USD)
      ['2025-02-03', 'DEPOSIT_USD', '60.00', '2040.00', false],
      ['2025-02-04', 'DEPOSIT_USD', '40.00', '1360.00', false],
    ]);
    expect(movements.every((m) => m.source === 'PARSED' && m.evidenceRef?.startsWith('KKP Dime!'))).toBe(true);
    expect(report).toMatchObject({
      counted: 4,
      skipped: { FROM_OTHER_BANK: 2, THAI_INTEREST: 1, PAYMENT: 1, EXCHANGE: 2, OTHER: 0 },
      review: [],
      duplicateRows: 0,
      covered: [{ from: '2025-01-01', to: '2025-03-31' }],
    });
  });

  it('counts the same rows once when the Thai and English copies are both imported', async () => {
    const twice = [...(await inputs()), { documentId: 'save-th', deposit: await depositOf(saveStatement) }];
    const once = movementsFromDeposits(await inputs(), trades);
    const both = movementsFromDeposits(twice, trades);
    expect(both.movements).toEqual(once.movements);
    expect(both.report.duplicateRows).toBe(saveStatement.rows.length - 1);
    expect(both.report.statements.map((s) => s.documentId)).toEqual(['fcd', 'save']);
  });

  it('asks the user when it cannot value or place a row', async () => {
    const save = await depositOf(saveStatement);
    const homeThb: DepositStatement = {
      ...save,
      rows: [...save.rows, { ...save.rows[0]!, kind: 'TRANSFER_IN', channel: 'KKAPI', date: '2025-03-31' }],
    };
    const { report, movements } = movementsFromDeposits([{ documentId: 's', deposit: homeThb }], []);
    expect(report.review.map((r) => [r.date, r.reason])).toEqual([
      ['2025-02-01', 'UNKNOWN_OUT'], // Save → DIME with no FCD statement to pair it with
      ['2025-03-31', 'MAYBE_HOME_THB'],
      ['2025-01-06', 'NO_RATE'],
      ['2025-01-06', 'NO_RATE'],
    ]);
    expect(movements).toEqual([]);
  });

  it('USD arriving in the FCD with no exchange that day came from abroad: a remittance', async () => {
    const fcd = await depositOf(fcdStatement);
    const { movements } = movementsFromDeposits([{ documentId: 'f', deposit: fcd }], []);
    expect(movements[0]).toMatchObject({ kind: 'USD_TO_THB', amountUSD: '100.00', isRemittanceToThailand: true });
    expect(movements[0]).not.toHaveProperty('fx');
    // outflows with no exchange to price them keep USD only
    expect(movements[1]).not.toHaveProperty('amountTHB');
  });

  it('trade rates: offshore only, per day, excluding voided rows', () => {
    const rates = tradeRates([
      ...trades,
      tx({ date: '2025-01-07', type: 'SEL', units: '1', gross: ['10.00', '350.00'] }),
      tx({ date: '2025-01-08', type: 'BUY', units: '1', gross: ['100', '100'], market: 'TH' }),
      tx({ date: '2025-01-09', type: 'BUY', units: '1', gross: ['10', '999'], excluded: true }),
    ]);
    expect(rates.map(([d, r]) => [d, r.toFixed()])).toEqual([['2025-01-07', '34.5']]);
  });

  it('a later trade beyond 10 days is not used; an earlier one within 30 days is', async () => {
    const save = await depositOf(saveStatement);
    const late = [tx({ date: '2025-01-20', type: 'BUY', units: '1', gross: ['10.00', '330.00'] })];
    expect(movementsFromDeposits([{ documentId: 's', deposit: save }], late).report.review).toHaveLength(3);
    const early = [tx({ date: '2024-12-20', type: 'BUY', units: '1', gross: ['10.00', '330.00'] })];
    const m = movementsFromDeposits([{ documentId: 's', deposit: save }], early).movements[0]!;
    expect(m).toMatchObject({ kind: 'THB_TO_USD', amountUSD: '151.48', fx: '33.000000' });
  });
});

describe('tax model with deposit statements (M9)', () => {
  const base = {
    movements: [] as CashMovement[],
    dividends: [],
    taxYears: [],
    settings: DEFAULT_TAX_SETTINGS,
    draftTwoYear: false,
    today: '2026-10-05',
  };
  // one purchase before the statement period, one inside it
  const transactions = [
    tx({ date: '2024-12-10', type: 'BUY', units: '1', gross: ['50.00', '1700.00'] }),
    tx({ date: '2025-01-07', type: 'BUY', units: '1', gross: ['10.00', '340.00'] }),
  ];

  it('statements replace the principal estimate only inside their period', async () => {
    const save = await depositOf(saveStatement);
    const m = buildTaxModel({ ...base, transactions, depositStatements: [{ documentId: 's', deposit: save }] });
    const inflows = m.movements.filter((x) => x.kind === 'THB_TO_USD' || x.kind === 'DEPOSIT_USD');
    expect(inflows.map((x) => [x.date, x.source])).toEqual([
      ['2024-12-10', 'ESTIMATE'],
      ['2025-01-06', 'PARSED'],
    ]);
    expect(m.principal.source).toBe('ESTIMATE');
    expect(m.principal.totalUSD).toBe('197.03');
    // the 2024 purchase is estimated, the statement's top-up is recorded
    expect(m.principal.estimatedUSD).toBe('50');
    expect(m.depositMovements).toHaveLength(1);
    expect(m.deposits.counted).toBe(2);
  });

  it('a transfer entered by hand still turns the whole estimate off (M6 rule)', async () => {
    const save = await depositOf(saveStatement);
    const hand: CashMovement = {
      id: 'h',
      date: '2024-12-09',
      kind: 'THB_TO_USD',
      amountUSD: '50',
      amountTHB: '1700',
      isRemittanceToThailand: false,
      source: 'MANUAL',
    };
    const m = buildTaxModel({
      ...base,
      movements: [hand],
      transactions,
      depositStatements: [{ documentId: 's', deposit: save }],
    });
    expect(m.movements.some((x) => x.source === 'ESTIMATE')).toBe(false);
    expect(m.principal).toMatchObject({ source: 'RECORDED', totalUSD: '197.03' });
  });
});
