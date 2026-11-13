import { describe, expect, it } from 'vitest';
import { decStr, isAmount, parseDec, sum } from '@/parsers/numbers';
import { addDays, bangkokDate, businessDaysBetween, parseDmy, parseLongDate } from '@/parsers/dates';
import { mergeSplitNumbers, normalizeText } from '@/parsers/normalize';
import { groupLines, valueForLabel } from '@/parsers/geometry';
import { parseOccSymbol, mapTxType } from '@/parsers/dime/rows';
import { maskAccountNo } from '@/parsers/dime/header';
import { formatDate, formatDec } from '@/lib/format';
import { hashString, sha256Hex } from '@/lib/hash';
import { readPref, writePref } from '@/lib/safeStorage';
import type { RawItem, RawPage } from '@/domain/types';

const item = (str: string, x: number, y: number, w = 20, h = 6): RawItem => ({ str, x, y, w, h });

describe('numbers (spec §4.3 step 6)', () => {
  it('parses grouping, signs and parentheses without floats', () => {
    expect(parseDec('1,234,567.89').toString()).toBe('1234567.89');
    expect(parseDec('(1.49)').toString()).toBe('-1.49');
    expect(parseDec('-3.10').toFixed(2)).toBe('-3.10');
    expect(decStr('0.2989580')).toBe('0.2989580');
    expect(decStr('(35.74)')).toBe('-35.74');
    expect(() => parseDec('USD')).toThrow();
    expect(sum(['0.1', '0.2', null]).toString()).toBe('0.3');
  });
  it('reads Thai-style negatives and grouping exactly, keeping the printed decimals', () => {
    expect(parseDec('-1,234.50').toString()).toBe('-1234.5');
    expect(parseDec('+7').toString()).toBe('7');
    expect(parseDec('(1,234.50)').toString()).toBe('-1234.5');
    expect(decStr('(1,234.50)')).toBe('-1234.50');
    expect(decStr('-1,234.5')).toBe('-1234.5');
    expect(decStr('1,000')).toBe('1000');
    expect(decStr('0.1000000')).toBe('0.1000000');
    for (const bad of ['', '1.2.3', '1,2,3x', '--1', '(1.00', '12 USD', '1e5']) expect(() => parseDec(bad)).toThrow();
  });
  it('recognises printed amounts only', () => {
    expect(['-1,234.50', '+3.10', '(1,234.50)', '7'].every(isAmount)).toBe(true);
    expect(['--1', '-', '(-1.00)', '1.', '.5', '1e5', '(1.00'].some(isAmount)).toBe(false);
    expect(['1,622.11', '0.00', '(1.19)', '40.0000000'].every(isAmount)).toBe(true);
    expect(['USD', '22/08/2025', '1.2.3', '(1.19', ''].some(isAmount)).toBe(false);
  });
});

describe('dates', () => {
  it('parses dd/MM/yyyy (CE and BE) and long English/Thai dates', () => {
    expect(parseDmy('02/06/2025')).toBe('2025-06-02');
    expect(parseDmy('02/06/2568')).toBe('2025-06-02');
    expect(parseDmy('31/02/2025')).toBeUndefined();
    expect(parseDmy('29/02/2024')).toBe('2024-02-29');
    expect(parseDmy('29/02/2025')).toBeUndefined();
    expect(parseDmy('29/02/2567')).toBe('2024-02-29'); // BE leap year
    expect(parseDmy('31/12/2400')).toBe('2400-12-31'); // 2400 is still CE; 2401+ is read as BE
    expect(parseDmy('01/01/2401')).toBe('1858-01-01');
    expect(parseDmy('2/6/2025')).toBeUndefined();
    expect(parseDmy('02-06-2025')).toBeUndefined();
    expect(parseDmy('00/06/2025')).toBeUndefined();
    expect(parseDmy('15/13/2025')).toBeUndefined();
    expect(parseLongDate('1 มกราคม 2569')).toBe('2026-01-01');
    expect(parseLongDate('29 February 2025')).toBeUndefined();
    expect(parseLongDate('22 August 2025')).toBe('2025-08-22');
    expect(parseLongDate('30 ธันวาคม 2568')).toBe('2025-12-30');
    expect(parseLongDate('1 Smarch 2025')).toBeUndefined();
  });
  it('counts business days and converts instants to Bangkok dates', () => {
    expect(businessDaysBetween('2025-08-22', '2025-08-25')).toBe(1); // Fri → Mon
    expect(addDays('2025-12-31', 1)).toBe('2026-01-01');
    expect(bangkokDate('2025-12-31T17:30:00Z')).toBe('2026-01-01');
    expect(bangkokDate('2025-12-31T16:59:59Z')).toBe('2025-12-31'); // 23:59:59 in Bangkok
    expect(bangkokDate('2025-12-31T17:00:00Z')).toBe('2026-01-01'); // midnight in Bangkok
    expect(bangkokDate('2025-03-01T00:00:00+07:00')).toBe('2025-03-01');
    expect(bangkokDate('2024-02-28T18:00:00Z')).toBe('2024-02-29');
    expect(bangkokDate('nope')).toBeUndefined();
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDays('2025-03-01', -1)).toBe('2025-02-28');
    expect(businessDaysBetween('2025-08-22', '2025-08-22')).toBe(0);
    expect(businessDaysBetween('2025-08-23', '2025-08-24')).toBe(0); // Sat → Sun
    expect(businessDaysBetween('2025-08-18', '2025-08-25')).toBe(5);
  });
});

describe('normalize (spec §4.1 step 4)', () => {
  it('applies NFC, drops zero-width chars, converts Thai digits, collapses spaces', () => {
    expect(normalizeText(' ๑๒/๐๓/๒๕๖๘​  x ')).toBe('12/03/2568 x');
  });
  it('joins number fragments split across font runs but never separate columns', () => {
    const merged = mergeSplitNumbers([
      item('26,443', 36, 267, 22),
      item('.16 USD', 58.5, 267, 20),
      item('+', 216, 307, 4),
      item('2,823.16', 220.5, 307),
    ]);
    expect(merged.map((i) => i.str)).toEqual(['26,443.16 USD', '+2,823.16']);
    const cols = mergeSplitNumbers([item('0.08', 466, 381, 10), item('0.00', 514, 381, 10)]);
    expect(cols).toHaveLength(2);
  });
});

describe('geometry', () => {
  const page: RawPage = {
    page: 1,
    items: [
      item('[th] effective', 247, 244),
      item('22/08/2025', 342, 248),
      item('25/08/2025', 530, 248),
      item('Effective Date', 247, 252, 36),
      item('Issue Date', 409, 252, 26),
    ],
  };
  it('reads the value above the English label, within its column (spec §4.2)', () => {
    const lbl = page.items[3]!;
    expect(valueForLabel(page, lbl, (s) => /\d{2}\//.test(s))?.str).toBe('22/08/2025');
    expect(valueForLabel(page, page.items[4]!, (s) => /\d{2}\//.test(s))?.str).toBe('25/08/2025');
  });
  it('groups lines for reading', () => {
    expect(groupLines(page.items).map((l) => l.items.length)).toEqual([1, 2, 2]);
  });
});

describe('row helpers', () => {
  it('parses OCC option symbols', () => {
    expect(parseOccSymbol('NVDA250822P00180500')).toEqual({
      underlying: 'NVDA',
      expiry: '2025-08-22',
      right: 'P',
      strike: '180.500',
      occSymbol: 'NVDA250822P00180500',
    });
    expect(parseOccSymbol('NVDA')).toBeUndefined();
  });
  it('maps unknown types to ADJ', () => {
    expect(mapTxType('EXP')).toEqual({ type: 'EXP', known: true });
    expect(mapTxType('XYZ')).toEqual({ type: 'ADJ', known: false });
  });
  it('masks account numbers', () => {
    expect(maskAccountNo('8000-0419-800')).toBe('****9800');
  });
});

describe('format & hash & prefs', () => {
  it('formats decimals and dates for display', () => {
    expect(formatDec('1234567.891')).toBe('1,234,567.89');
    expect(formatDec('-0.5', 2)).toBe('-0.50');
    expect(formatDec(null)).toBe('–');
    expect(formatDate('2026-06-26', 'en')).toBe('26 Jun 2026');
    expect(formatDate('2026-06-26', 'th')).toMatch(/2569/);
  });
  it('hashes', async () => {
    expect(hashString('a')).toBe(hashString('a'));
    expect(hashString('a')).not.toBe(hashString('b'));
    expect(await sha256Hex(new TextEncoder().encode('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
  it('survives missing localStorage', () => {
    expect(readPref('x', 'fallback')).toBe('fallback');
    expect(() => writePref('x', 1)).not.toThrow();
  });
});
