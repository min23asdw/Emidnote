import { describe, expect, it } from 'vitest';
import { caretAt, eraseAcrossSeparator, groupNumber, keptBefore, ungroupNumber } from '@/lib/numberInput';

describe('number field grouping', () => {
  it('groups the whole part only and keeps half-typed input', () => {
    expect(groupNumber('')).toBe('');
    expect(groupNumber('123')).toBe('123');
    expect(groupNumber('1234')).toBe('1,234');
    expect(groupNumber('1234567.891')).toBe('1,234,567.891');
    expect(groupNumber('1234.')).toBe('1,234.');
    expect(groupNumber('.5')).toBe('.5');
    expect(groupNumber('-1234.5')).toBe('-1,234.5');
    expect(groupNumber('-')).toBe('-');
  });
  it('round-trips through ungrouping, including pasted amounts', () => {
    expect(ungroupNumber('1,234,567.89')).toBe('1234567.89');
    expect(ungroupNumber(' 1 000 ')).toBe('1000');
    for (const raw of ['0', '1000', '1234567.5', '-98765.4321', '12.'])
      expect(ungroupNumber(groupNumber(raw))).toBe(raw);
  });
  it('puts the caret back after the same digit', () => {
    // typed "5" at the end of "1,234" → "1,2345" → shown "12,345", caret stays at the end
    const kept = keptBefore('1,2345', 6);
    expect(kept).toBe(5);
    expect(caretAt('12,345', kept)).toBe(6);
    // typed in the middle: "1|234" → "19|234" → shown "19,234", caret after the 9
    expect(caretAt('19,234', keptBefore('19234', 2))).toBe(2);
    expect(caretAt('1,234', 0)).toBe(0);
  });
  it('makes Backspace and Delete next to a comma remove the neighbouring digit', () => {
    // "1,|234" Backspace → the browser drops the comma, leaving "1|234"
    expect(eraseAcrossSeparator('1234', keptBefore('1234', 1), 'deleteContentBackward')).toEqual({
      raw: '234',
      kept: 0,
    });
    // "1|,234" Delete → "1|234"
    expect(eraseAcrossSeparator('1234', 1, 'deleteContentForward')).toEqual({ raw: '134', kept: 1 });
    expect(eraseAcrossSeparator('1234', 1, 'insertText')).toBeNull();
  });
});
