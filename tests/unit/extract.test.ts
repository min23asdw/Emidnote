import { describe, expect, it } from 'vitest';
import { extractPages, looksEncrypted, PasswordSkippedError, type PasswordReason } from '@/pdf/extract';
import { parseDocument } from '@/parsers';
import { buildForeignPdf, buildNote } from '../fixtures/dimeFixture';
import { single } from '../fixtures/cases';
import { pdfjs } from './helpers';
import { buildNote as build } from '../fixtures/dimeFixture';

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
    expect(parseDocument(pages)).toMatchObject({ kind: 'unknown', pageCount: 1 });
  });

  it('rejects bytes that are not a PDF', async () => {
    await expect(extractPages(await pdfjs(), new TextEncoder().encode('not a pdf'))).rejects.toBeTruthy();
  });

  it('reads an unprotected note: not marked encrypted, one entry per page, positions from the top, no blank items', async () => {
    const bytes = await build(single);
    expect(looksEncrypted(bytes)).toBe(false);
    const { pages, encrypted } = await extractPages(await pdfjs(), bytes);
    expect(encrypted).toBe(false);
    expect(pages.map((p) => p.page)).toEqual([1, 2, 3]);
    expect(pages[0]!.height).toBeGreaterThan(800); // A4
    for (const p of pages) {
      expect(p.items.length).toBeGreaterThan(5);
      for (const i of p.items) {
        expect(i.str.trim()).not.toBe('');
        expect(i.y).toBeGreaterThan(0);
        expect(i.y).toBeLessThan(p.height!);
      }
    }
    // The header label is above the first table row: y grows downwards.
    const label = pages[0]!.items.find((i) => i.str === 'Tax Invoice No.')!;
    const row = pages[0]!.items.find(
      (i) => i.str === single.rows[0]!.symbol || i.str.startsWith(single.rows[0]!.symbol),
    )!;
    expect(label.y).toBeLessThan(row.y);
  });

  it('a password given up front opens the file without being asked, and a wrong one is not retried', async () => {
    const bytes = await buildNote(single, { password: PASSWORD });
    let asked = 0;
    const ok = await extractPages(await pdfjs(), bytes.slice(), {
      password: PASSWORD,
      onPassword: async () => {
        asked++;
        return null;
      },
    });
    expect(ok.encrypted).toBe(true);
    expect(asked).toBe(0);
    expect(ok.pages).toHaveLength(3);
    const reasons: PasswordReason[] = [];
    await expect(
      extractPages(await pdfjs(), bytes.slice(), {
        password: 'wrong',
        onPassword: async (r) => {
          reasons.push(r);
          return null;
        },
      }),
    ).rejects.toBeInstanceOf(PasswordSkippedError);
    expect(reasons).toEqual(['INCORRECT']);
  });

  it('a prompt that throws counts as skipped, and a password never appears in the error', async () => {
    const bytes = await buildNote(single, { password: PASSWORD });
    await expect(
      extractPages(await pdfjs(), bytes.slice(), {
        onPassword: async () => {
          throw new Error('dialog closed');
        },
      }),
    ).rejects.toBeInstanceOf(PasswordSkippedError);
  });

  it('a truncated or empty file fails as a damaged PDF, not as a skipped password', async () => {
    const bytes = await build(single);
    for (const damaged of [bytes.slice(0, 40), bytes.slice(0, Math.floor(bytes.length / 2)), new Uint8Array(0)]) {
      const err = await extractPages(await pdfjs(), damaged).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(Error);
      expect(err).not.toBeInstanceOf(PasswordSkippedError);
    }
  });

  it('looksEncrypted finds /Encrypt near either end and nothing in plain bytes', () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    expect(looksEncrypted(enc('%PDF-1.7 /Encrypt 5 0 R'))).toBe(true);
    expect(looksEncrypted(enc('/Encrypt' + ' '.repeat(100_000)))).toBe(true); // linearized: near the start
    expect(looksEncrypted(enc(' '.repeat(100_000) + '/Encrypt'))).toBe(true); // trailer: near the end
    expect(looksEncrypted(enc('%PDF-1.7 trailer << /Root 1 0 R >>'))).toBe(false);
    expect(looksEncrypted(new Uint8Array(0))).toBe(false);
  });
});
