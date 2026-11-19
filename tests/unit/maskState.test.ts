import { afterEach, describe, expect, it } from 'vitest';
import { MASK_GLYPHS, maskAxis, maskCount, maskDec, maskDigits, maskMoney, setNumbersMasked } from '@/lib/maskState';

const g = `[${MASK_GLYPHS}]`;

describe('mask placeholders', () => {
  afterEach(() => setNumbersMasked(false));

  it('prints money as a fixed six-glyph shape, whatever the amount', () => {
    setNumbersMasked(true);
    for (const v of [1, 123_456_789.12, -42]) expect(maskMoney(v)).toMatch(new RegExp(`^${g}{3},${g}{3}$`, 'u'));
    expect(maskAxis(5)).toMatch(new RegExp(`^${g}{3}$`, 'u'));
  });

  it('never shows a real digit or the x placeholder', () => {
    setNumbersMasked(true);
    expect(maskMoney(9)).not.toMatch(/[0-9x]/);
    expect(maskDigits('12.3%')).not.toMatch(/[0-9]/);
  });

  it('keeps the shape of counts and percentages', () => {
    setNumbersMasked(true);
    expect(maskDigits('12.3%')).toMatch(new RegExp(`^${g}{2}\\.${g}%$`, 'u'));
    expect(maskCount(7)).toMatch(new RegExp(`^${g}$`, 'u'));
  });

  it('is stable for the same value while on, so re-renders do not flicker', () => {
    setNumbersMasked(true);
    expect(maskMoney(1000)).toBe(maskMoney(1000));
    expect(maskDigits('45%')).toBe(maskDigits('45%'));
  });

  it('varies between values, so the page does not read as one repeated stamp', () => {
    setNumbersMasked(true);
    const seen = new Set(Array.from({ length: 20 }, (_, i) => maskMoney(i)));
    expect(seen.size).toBeGreaterThan(10);
  });

  it('gives table decimals a fixed shape per column: amounts as money, units and prices by their places', () => {
    setNumbersMasked(true);
    expect(maskDec('1,234.56', 2)).toMatch(new RegExp(`^${g}{3},${g}{3}$`, 'u'));
    for (const units of ['0.1234567', '12,345.1234567'])
      expect(maskDec(units, 7)).toMatch(new RegExp(`^${g}{3}\\.${g}{7}$`, 'u'));
    expect(maskDec('35.1234', 4)).toMatch(new RegExp(`^${g}{3}\\.${g}{4}$`, 'u'));
    expect(maskDec('12', 0)).toMatch(new RegExp(`^${g}{3}$`, 'u'));
  });

  it('shows counts as is when off', () => {
    expect(maskCount(12)).toBe('12');
  });
});
