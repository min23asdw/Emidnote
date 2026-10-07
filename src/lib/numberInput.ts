/**
 * Thousands separators for number fields. The field shows `1,234.5`; the form state keeps `1234.5`, so the
 * typing filters, validation and saved values never see a comma.
 */

/** `"-1234567.50"` → `"-1,234,567.50"`. Only the whole part is grouped; a half-typed `"1234."` stays half-typed. */
export function groupNumber(raw: string): string {
  const m = /^([-+]?)(\d*)(.*)$/s.exec(raw);
  if (!m) return raw;
  const [, sign = '', int = '', rest = ''] = m;
  return `${sign}${int.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${rest}`;
}

/** What the person typed or pasted, minus grouping: `"1,234.5"` → `"1234.5"`. */
export const ungroupNumber = (shown: string): string => shown.replace(/[,\s]/g, '');

/** How many non-separator characters sit before `caret` in `shown`. */
export const keptBefore = (shown: string, caret: number): number => ungroupNumber(shown.slice(0, caret)).length;

/** The caret index in `shown` that has `kept` non-separator characters before it. */
export function caretAt(shown: string, kept: number): number {
  if (kept <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < shown.length; i++) {
    if (shown[i] !== ',') seen++;
    if (seen === kept) return i + 1;
  }
  return shown.length;
}

/**
 * Backspace or Delete next to a comma only removes the comma, which grouping puts straight back. Remove the digit
 * on the far side of it instead, so the key does what the person meant.
 */
export function eraseAcrossSeparator(
  raw: string,
  kept: number,
  inputType: string | undefined,
): { raw: string; kept: number } | null {
  if (inputType === 'deleteContentBackward' && kept > 0)
    return { raw: raw.slice(0, kept - 1) + raw.slice(kept), kept: kept - 1 };
  if (inputType === 'deleteContentForward' && kept < raw.length)
    return { raw: raw.slice(0, kept) + raw.slice(kept + 1), kept };
  return null;
}
