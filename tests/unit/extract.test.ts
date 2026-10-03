import { describe, expect, it } from 'vitest';
import { extractPages, looksEncrypted, PasswordSkippedError, type PasswordReason } from '@/pdf/extract';
import { parseDocument } from '@/parsers';
import { buildForeignPdf, buildNote } from '../fixtures/dimeFixture';
import { single } from '../fixtures/cases';
import { pdfjs } from './helpers';

const PASSWORD = '30041991'; // Dime's own documented example, not a real person's

describe('extractPages with pdf.js (spec §4.1)', () => {
  it('reports NEED then INCORRECT through onPassword, and opens with the right password', async () => {
    const bytes = await buildNote(single, { password: PASSWORD });
    expect(looksEncrypted(bytes)).toBe(true);
    const reasons: PasswordReason[] = [];
    const answers = ['00000000', PASSWORD];
    const { pages, encrypted } = await extractPages(await pdfjs(), bytes.slice(), {
      onPassword: async (reason) => {
        reasons.push(reason);
        return answers.shift() ?? null;
      },
    });
    expect(reasons).toEqual(['NEED', 'INCORRECT']);
    expect(encrypted).toBe(true);
    expect(parseDocument(pages).kind).toBe('parsed');
  });

  it('gives up cleanly when no password is provided', async () => {
    const bytes = await buildNote(single, { password: PASSWORD });
    await expect(extractPages(await pdfjs(), bytes.slice())).rejects.toBeInstanceOf(PasswordSkippedError);
    await expect(extractPages(await pdfjs(), bytes.slice(), { password: 'wrong' })).rejects.toBeInstanceOf(
      PasswordSkippedError,
    );
  });

  it('never puts the password in errors', async () => {
    const bytes = await buildNote(single, { password: PASSWORD });
    const err = await extractPages(await pdfjs(), bytes.slice(), { onPassword: async () => null }).catch(
      (e: unknown) => e,
    );
    expect(String(err)).not.toContain(PASSWORD);
    expect(JSON.stringify(err)).not.toContain(PASSWORD);
  });

  it('classifies a non-Dime PDF as unknown (by content, not file name)', async () => {
    const { pages, encrypted } = await extractPages(await pdfjs(), await buildForeignPdf());
    expect(encrypted).toBe(false);
    expect(parseDocument(pages)).toEqual({ kind: 'unknown', pageCount: 1 });
  });

  it('rejects bytes that are not a PDF', async () => {
    await expect(extractPages(await pdfjs(), new TextEncoder().encode('not a pdf'))).rejects.toBeTruthy();
  });
});
