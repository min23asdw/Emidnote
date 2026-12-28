/**
 * Invariant: a normal ("clean") document of every type parses with no WARN/ERROR issue at all.
 *
 * Why it exists: rule P6 once fired on every real confirmation note because page 2 is a terms page with 4+ digit
 * numbers (years, phone numbers, references) and the synthetic notes had no such page. The fixture builder now
 * writes that page (see termsPage in tests/fixtures/dimeFixture.ts), and this test fails on any new false warning.
 * Fixtures that intentionally carry issues are listed in EXCEPTIONS with the reason, never silently skipped.
 */
import { describe, expect, it } from 'vitest';
import { extractPages } from '@/pdf/extract';
import { parseDocument } from '@/parsers';
import type { RawPage, ValidationIssue } from '@/domain/types';
import * as cases from '../fixtures/cases';
import { buildNote, type NoteSpec } from '../fixtures/dimeFixture';
import { buildKkpStatement, fcdStatement, saveStatement } from '../fixtures/kkpFixture';
import { pdfjs } from './helpers';

/** Fixtures in cases.ts that are not clean on purpose. Anything else exported there must parse clean. */
const EXCEPTIONS: Record<string, string> = {
  brokenTotal: 'its total is wrong on purpose, to prove V-rule detection',
};

const isSpec = (v: unknown): v is NoteSpec =>
  typeof v === 'object' && v !== null && 'kind' in v && ['OS', 'TH', 'MF'].includes((v as { kind: string }).kind);

const noteSpecs = Object.entries(cases).filter((e): e is [string, NoteSpec] => isSpec(e[1]));

const serious = (issues: readonly ValidationIssue[]): string[] =>
  issues.filter((i) => i.level === 'WARN' || i.level === 'ERROR').map((i) => `${i.rule} ${i.level} ${i.message}`);

async function parsePages(pages: readonly RawPage[]): Promise<{ docType: string; issues: ValidationIssue[] }> {
  const outcome = parseDocument(pages);
  if (outcome.kind === 'unknown') throw new Error('document was not recognised');
  return { docType: outcome.result.docType, issues: outcome.result.issues };
}

describe('clean documents have zero warnings or errors', () => {
  it('finds every note fixture, so a new one cannot dodge the check', () => {
    expect(noteSpecs.length).toBeGreaterThanOrEqual(10);
    for (const name of Object.keys(EXCEPTIONS)) expect(noteSpecs.map((e) => e[0])).toContain(name);
  });

  for (const [name, spec] of noteSpecs) {
    if (EXCEPTIONS[name]) continue;
    it(`confirmation note ${name} (${spec.kind}) has a terms page and no issues`, async () => {
      const pages = (await extractPages(await pdfjs(), await buildNote(spec))).pages;
      // The realistic last page must really be there with its numbers, or this guard proves nothing.
      const last = pages[pages.length - 1]!;
      expect(last.items.filter((i) => /^\d{4,}$/.test(i.str)).length).toBeGreaterThanOrEqual(3);
      const r = await parsePages(pages);
      expect(r.docType).toBe(
        { OS: 'OFFSHORE_CONFIRMATION_NOTE', TH: 'TH_CONFIRMATION_NOTE', MF: 'MF_CONFIRMATION_NOTE' }[spec.kind],
      );
      expect(serious(r.issues)).toEqual([]);
    });
  }

  for (const [name, spec] of [
    ['saveStatement', saveStatement],
    ['fcdStatement', fcdStatement],
  ] as const) {
    it(`KKP deposit statement ${name}`, async () => {
      const pages = (await extractPages(await pdfjs(), await buildKkpStatement(spec))).pages;
      const r = await parsePages(pages);
      expect(r.docType).toBe('DEPOSIT_STATEMENT');
      expect(serious(r.issues)).toEqual([]);
    });
  }

  it('Dime monthly statement with a summary page and a terms page', async () => {
    const at = (strs: [string, number][]) => strs.map(([str, x], i) => ({ str, x, y: 100 + i * 15, w: 100, h: 10 }));
    const pages: RawPage[] = [
      {
        page: 1,
        items: at([
          ['Offshore Securities Account Monthly Statement', 20],
          ['( ไม่รวมเงินปันผลตั้งแต่ลงทุน 12.34 USD ≈ 400.00 THB )', 20],
          ['1 USD = 32.14 THB', 20],
          ['ข้อมูล ณ 30 กันยายน 2568 / As of 30 September 2025', 20],
        ]),
      },
      {
        page: 2,
        items: at([
          ['Terms 2024', 20],
          ['0212345678', 167],
          ['20250601123', 264],
          ['1999', 295],
        ]),
      },
    ];
    const r = await parsePages(pages);
    expect(r.docType).toBe('OFFSHORE_MONTHLY_STATEMENT');
    expect(serious(r.issues)).toEqual([]);
  });
});
