import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Decimal from 'decimal.js';
import { monthlyStatementParser, readStatementSummary } from '@/parsers/dime/monthlyStatement';
import { parseDocument } from '@/parsers';
import { dividendsFromStatements, type StatementPoint } from '@/domain/tax/statementDividends';
import { buildTaxModel } from '@/domain/tax/model';
import { DEFAULT_TAX_SETTINGS, type Dividend } from '@/domain/tax/types';
import { openDb, type EmidDB } from '@/db/dexie';
import { isOutdatedStatement, knownDocumentIds, saveDocument, toSourceDocument } from '@/db/repository';
import type { RawPage, SourceDocument } from '@/domain/types';

const eq = (a: string | undefined, b: string) => expect(new Decimal(a ?? 'NaN').eq(b), `${a} = ${b}`).toBe(true);

/** A page made of one item per string, like pdf.js gives for the statement summary (synthetic values). */
const page = (n: number, ...strs: string[]): RawPage => ({
  page: n,
  items: strs.map((str, i) => ({ str, x: 20, y: 100 + i * 15, w: 100, h: 10 })),
});
const summary = (date: string, usd: string, thb: string) => [
  'Offshore Securities Account Monthly Statement',
  `( ไม่รวมเงินปันผลตั้งแต่ลงทุน ${usd} USD ≈ ${thb} THB )`,
  '1 USD = 32.14 THB',
  `ข้อมูล ณ 30 กันยายน 2568 / As of ${date}`,
];

describe('monthly statement summary (M6)', () => {
  it('reads date, gross dividends to date and the BOT rate', () => {
    expect(readStatementSummary(summary('30 September 2025', '1,103.74', '33,333.89').join(' '))).toEqual({
      asOf: '2025-09-30',
      dividendsToDateUSD: '1103.74',
      dividendsToDateTHB: '33333.89',
      fxBot: '32.14',
    });
    // No dividend phrase = no dividends yet (QA P5): the summary is kept with zero dividends.
    expect(readStatementSummary('As of 30 September 2025')).toEqual({
      asOf: '2025-09-30',
      dividendsToDateUSD: '0',
      dividendsToDateTHB: '0',
    });
    expect(readStatementSummary('( ไม่รวมเงินปันผลตั้งแต่ลงทุน 1.00 USD ≈ 32.00 THB )')).toBeUndefined();
  });

  it('rejects an "As of" date that does not exist (misread 31 June)', () => {
    expect(readStatementSummary(summary('31 June 2025', '1.00', '32.00').join(' '))).toBeUndefined();
    expect(readStatementSummary(summary('1 June 2025', '1.00', '32.00').join(' '))?.asOf).toBe('2025-06-01');
  });

  it('finds the offshore statement on a later page (December files open with a mutual-fund statement)', () => {
    const pages = [
      page(1, 'Mutual Fund Account Monthly Statement', 'As of 30 December 2024'),
      page(2, ...summary('31 December 2024', '10.83', '366.37')),
    ];
    expect(monthlyStatementParser.detect(pages)).toBeGreaterThan(0.6);
    const r = parseDocument(pages);
    expect(r.kind).toBe('unsupported');
    if (r.kind !== 'unknown')
      expect(r.result.statement).toMatchObject({ asOf: '2024-12-31', dividendsToDateUSD: '10.83' });
  });

  it('a statement without the summary still classifies, with a warning', () => {
    const r = monthlyStatementParser.parse([page(1, 'Offshore Securities Account Monthly Statement')]);
    expect(r.statement).toBeUndefined();
    expect(r.issues.map((i) => i.rule)).toEqual(['P1']);
  });
});

const point = (asOf: string, usd: string, documentId = asOf): StatementPoint => ({
  asOf,
  dividendsToDateUSD: usd,
  dividendsToDateTHB: '0',
  fxBot: '32',
  documentId,
});
const manual = (payDate: string, gross: string): Dividend => ({
  id: `m${payDate}`,
  symbol: 'KO',
  payDate,
  grossUSD: gross,
  whtUSD: '0',
  whtRate: '0',
  netUSD: gross,
});

describe('dividends estimated from statements (M6)', () => {
  it('one entry per rise in the running total, 15% assumed, dated on the later statement', () => {
    const r = dividendsFromStatements(
      [
        point('2024-08-30', '0.00'),
        point('2024-09-30', '0.30'),
        point('2024-10-31', '2.23'),
        point('2024-11-29', '2.23'),
      ],
      [],
    );
    expect(r.estimates.map((d) => [d.payDate, d.grossUSD, d.whtUSD, d.netUSD, d.periodFrom])).toEqual([
      ['2024-09-30', '0.30', '0.05', '0.25', '2024-08-30'],
      ['2024-10-31', '1.93', '0.29', '1.64', '2024-09-30'],
    ]);
    expect(r.estimates.every((d) => d.source === 'STATEMENT' && d.estimated)).toBe(true);
    expect(r.latest?.asOf).toBe('2024-11-29');
  });

  it('counts a re-sent copy of the same month once, and needs no order', () => {
    const r = dividendsFromStatements(
      [point('2025-07-31', '78.25', 'b'), point('2025-06-30', '56.38'), point('2025-07-31', '78.25', 'a')],
      [],
    );
    expect(r.estimates.map((d) => d.grossUSD)).toEqual(['56.38', '21.87']);
  });

  it('hand-entered dividends in a period are used instead of the estimate', () => {
    const r = dividendsFromStatements(
      [point('2025-01-31', '10'), point('2025-02-28', '30')],
      [manual('2025-02-10', '15'), manual('2025-03-05', '99')],
    );
    expect(r.estimates.map((d) => [d.payDate, d.grossUSD])).toEqual([
      ['2025-01-31', '10.00'],
      ['2025-02-28', '5.00'],
    ]);
    eq(r.coveredByManualUSD, '15');
    // fully covered: no estimate for that period
    expect(dividendsFromStatements([point('2025-01-31', '10')], [manual('2025-01-02', '12')]).estimates).toEqual([]);
  });

  it('a falling total is flagged, not guessed', () => {
    const r = dividendsFromStatements(
      [point('2025-01-31', '10'), point('2025-02-28', '8'), point('2025-03-31', '9')],
      [],
    );
    expect(r.warnings).toEqual([{ kind: 'DECREASE', asOf: '2025-02-28', fromUSD: '10', toUSD: '8' }]);
    expect(r.estimates.map((d) => d.grossUSD)).toEqual(['10.00', '1.00']);
  });

  it('feeds the tax model: grossed-up dividend income and the credit when brought home', () => {
    const m = buildTaxModel({
      transactions: [],
      movements: [
        {
          id: 'in',
          date: '2025-01-02',
          kind: 'THB_TO_USD',
          amountUSD: '0',
          isRemittanceToThailand: false,
          source: 'MANUAL',
        },
        {
          id: 'home',
          date: '2025-12-01',
          kind: 'USD_TO_THB',
          amountUSD: '85',
          fx: '35',
          isRemittanceToThailand: true,
          source: 'MANUAL',
        },
      ],
      dividends: [],
      statements: [point('2024-12-31', '0'), point('2025-06-30', '100')],
      taxYears: [],
      settings: DEFAULT_TAX_SETTINGS,
      draftTwoYear: false,
      today: '2026-10-04',
    });
    expect(m.dividends).toHaveLength(1);
    const y = m.years.find((x) => x.year === 2025)!;
    eq(y.foreign!.dividendGrossTHB, '3500'); // 85 net = 100 gross at 35
    eq(y.foreign!.dividendWhtTHB, '525');
  });
});

describe('re-reading statements stored by an older parser (M6)', () => {
  let db: EmidDB;
  let n = 0;
  beforeEach(async () => {
    db = openDb(`stmt-${++n}`);
    await db.open();
  });
  afterEach(async () => {
    await db.delete();
  });

  const meta = {
    fileName: 'Dime_monthly_statement_X_92025.pdf',
    fileSize: 1,
    importedAt: '2026-10-04T00:00:00Z',
    importBatchId: 'b',
  };
  const old = (patch: Partial<SourceDocument>): SourceDocument => ({
    ...toSourceDocument('s'.repeat(64), true, { kind: 'unknown', pageCount: 9 }, meta),
    ...patch,
  });

  it('old statements and old unknown files are not "known", so the same import re-reads them', async () => {
    expect(isOutdatedStatement(old({ docType: 'OFFSHORE_MONTHLY_STATEMENT', parserVersion: 0 }))).toBe(true);
    expect(isOutdatedStatement(old({ parserVersion: 0 }))).toBe(true); // a December file stored as unknown
    expect(isOutdatedStatement(old({}))).toBe(false); // unknown under the current classifier
    await db.documents.put(
      old({ docType: 'OFFSHORE_MONTHLY_STATEMENT', parserVersion: 0, emailDate: '2025-10-01T00:00:00Z' }),
    );
    expect((await knownDocumentIds(db)).size).toBe(0);
    const fresh = toSourceDocument(
      's'.repeat(64),
      true,
      parseDocument([page(1, ...summary('30 September 2025', '103.74', '3333.89'))]),
      meta,
    );
    expect(await saveDocument(db, fresh)).toBe('saved');
    const stored = (await db.documents.get('s'.repeat(64)))!;
    expect(stored.statement?.dividendsToDateUSD).toBe('103.74');
    expect(stored.emailDate).toBe('2025-10-01T00:00:00Z'); // where it came from is kept
    expect((await knownDocumentIds(db)).size).toBe(1);
    expect(await saveDocument(db, fresh)).toBe('duplicate');
  });
});
