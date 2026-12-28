import { afterEach, describe, expect, it } from 'vitest';
import { needsLegacyPdfjs } from '@/pdf/compat';

const P = Promise as unknown as { try?: unknown };
const orig = P.try;
afterEach(() => {
  P.try = orig;
});

describe('needsLegacyPdfjs', () => {
  it('asks for the legacy build when a built-in pdf.js needs is missing', () => {
    P.try = undefined;
    expect(needsLegacyPdfjs()).toBe(true);
  });
  it('keeps the modern build when every built-in exists', () => {
    P.try = () => undefined;
    const m = Math as unknown as { sumPrecise?: unknown };
    const map = Map.prototype as unknown as { getOrInsertComputed?: unknown };
    const saved = [m.sumPrecise, map.getOrInsertComputed];
    m.sumPrecise ??= () => 0;
    map.getOrInsertComputed ??= () => 0;
    try {
      expect(needsLegacyPdfjs()).toBe(false);
    } finally {
      m.sumPrecise = saved[0];
      map.getOrInsertComputed = saved[1];
    }
  });
});
