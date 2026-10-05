/**
 * Thai has no spaces between words, so a PDF line breaker sees one long "word" (spec §2, Thai segmentation row).
 * Joining Intl.Segmenter's words with U+200B gives pdfmake a break opportunity at every word boundary. The report
 * font carries an empty zero-width glyph for U+200B (scripts/fonts/add-zwsp.py), so nothing is drawn there.
 */

export const ZWSP = '​';
const THAI = /[฀-๿]/;

let segmenter: Intl.Segmenter | null | undefined;
const getSegmenter = (): Intl.Segmenter | null => {
  if (segmenter === undefined)
    segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('th', { granularity: 'word' }) : null;
  return segmenter;
};

/** Never break before closing punctuation or after opening punctuation: "(บาท)" and "7." stay whole. */
const NO_BREAK_BEFORE = /^[\s)\]}.,:;!?%…]/;
const NO_BREAK_AFTER = /[\s([{]$/;

/** Text with a zero-width space between Thai words; text without Thai comes back unchanged. */
export function breakThai(text: string): string {
  const seg = getSegmenter();
  if (!seg || !THAI.test(text)) return text;
  let out = '';
  for (const { segment } of seg.segment(text)) {
    const hint =
      out !== '' &&
      (THAI.test(out.slice(-1)) || THAI.test(segment[0] ?? '')) &&
      !NO_BREAK_AFTER.test(out) &&
      !NO_BREAK_BEFORE.test(segment);
    out += hint ? ZWSP + segment : segment;
  }
  return out;
}
