import { describe, expect, it } from 'vitest';
import { formatDateRange } from '@/lib/formatDate';

// Intl may put thin or no-break spaces around the dash (\s matches them); compare with plain spaces.
const plain = (s: string) => s.replace(/\s+/g, ' ');

describe('formatDateRange', () => {
  it('names the month and year once when both dates share them', () => {
    expect(plain(formatDateRange('2025-07-10', '2025-07-15', 'th'))).toBe('10–15 ก.ค. 2568');
  });

  it('names the year once across two months', () => {
    expect(plain(formatDateRange('2025-06-27', '2025-07-01', 'th'))).toBe('27 มิ.ย. – 1 ก.ค. 2568');
  });

  it('spells out both years across a new year', () => {
    expect(plain(formatDateRange('2024-12-27', '2025-01-03', 'th'))).toBe('27 ธ.ค. 2567 – 3 ม.ค. 2568');
  });

  it('shows one date when both are the same day', () => {
    expect(formatDateRange('2025-07-10', '2025-07-10', 'th')).toBe('10 ก.ค. 2568');
  });

  it('formats English with the Gregorian year', () => {
    expect(plain(formatDateRange('2025-06-27', '2025-07-01', 'en'))).toBe('27 Jun – 1 Jul 2025');
  });
});
