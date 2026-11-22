import { MAX_CELL_CHARS } from './limits';

/** Text that is plainly a number (possibly with grouping, a sign or parentheses): a leading `-` or `+` is real there. */
const NUMBERISH = /^[-+(]?\s*[\d.,\s']+\)?$/;
const FORMULA_START = /^[=+\-@]/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

/**
 * Text from a file, made safe to keep and to export again (CSV/formula injection): control characters go, the length
 * is capped, and a leading `=`, `+`, `-` or `@` is stripped unless the whole text is a number.
 */
export function sanitizeText(raw: string): string {
  let s = raw.replace(CONTROL, '').trim();
  if (s.length > MAX_CELL_CHARS) s = s.slice(0, MAX_CELL_CHARS);
  if (FORMULA_START.test(s) && !NUMBERISH.test(s)) s = s.replace(/^[=+\-@\s]+/, '');
  return s;
}
