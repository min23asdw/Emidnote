import { extractPages, type PdfjsLike } from '@/pdf/extract';
import { parseDocument, type ParseResult } from '@/parsers';
import type { RawPage } from '@/domain/types';
import { buildNote, type NoteSpec } from '../fixtures/dimeFixture';

let lib: PdfjsLike | undefined;
export async function pdfjs(): Promise<PdfjsLike> {
  lib ??= (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfjsLike;
  return lib;
}

export async function pagesOf(spec: NoteSpec, password?: string): Promise<RawPage[]> {
  const bytes = await buildNote(spec, password ? { password } : {});
  return (await extractPages(await pdfjs(), bytes, password ? { password } : {})).pages;
}

export async function parseSpec(spec: NoteSpec): Promise<ParseResult> {
  const outcome = parseDocument(await pagesOf(spec));
  if (outcome.kind !== 'parsed') throw new Error(`expected a parsed document, got ${outcome.kind}`);
  return outcome.result;
}

export const plain = (s: string): string => s.replace(/,/g, '').replace(/^\((.*)\)$/, '-$1');

/** dd/mm/yyyy → yyyy-mm-dd */
export const iso = (dmy: string): string => dmy.split('/').reverse().join('-');
