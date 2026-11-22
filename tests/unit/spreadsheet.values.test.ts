import { describe, expect, it } from 'vitest';
import { guessMapping } from '@/features/import/spreadsheet/guessMapping';
import { ownHeadersFrom } from '@/features/import/spreadsheet/ownHeaders';
import { detectDateFormat, parseDate } from '@/features/import/spreadsheet/parseDate';
import { detectDecimal, parseNumber } from '@/features/import/spreadsheet/parseNumber';
import { defaultSideMap, distinctSides, guessSide } from '@/features/import/spreadsheet/sides';
import th from '@/i18n/th.json';
import en from '@/i18n/en.json';

const own = ownHeadersFrom(th.tx.col, en.tx.col);

describe('header guessing', () => {
  it('maps English names', () => {
    const m = guessMapping(['Trade Date', 'Ticker', 'Side', 'Quantity', 'Price', 'Currency', 'Commission'], own);
    expect(m).toMatchObject({ tradeDate: 0, symbol: 1, side: 2, units: 3, price: 4, currency: 5, fee: 6 });
  });

  it('maps Thai names', () => {
    const m = guessMapping(
      ['วันที่ซื้อขาย', 'ชื่อหุ้น', 'ซื้อ/ขาย', 'จำนวนหุ้น', 'ราคา', 'สกุลเงิน', 'ค่าธรรมเนียม'],
      own,
    );
    expect(m).toMatchObject({ tradeDate: 0, symbol: 1, side: 2, units: 3, price: 4, currency: 5, fee: 6 });
  });

  it('maps the app export headers in both languages, each column once', () => {
    for (const lang of [th, en]) {
      const c = lang.tx.col;
      const headers = [
        c.tradeDate,
        c.type,
        c.symbol,
        c.units,
        c.unitPrice,
        c.currency,
        c.grossCcy,
        c.grossThb,
        c.feeCcy,
        c.orderId,
        c.market,
      ];
      const m = guessMapping(headers, own);
      expect(m).toMatchObject({
        tradeDate: 0,
        side: 1,
        symbol: 2,
        units: 3,
        price: 4,
        currency: 5,
        gross: 6,
        thbAmount: 7,
        fee: 8,
        orderId: 9,
        market: 10,
      });
      expect(new Set(Object.values(m)).size).toBe(Object.values(m).length);
    }
  });
});

describe('dates', () => {
  it('detects an unambiguous order from the data', () => {
    expect(detectDateFormat(['25/12/2024', '01/02/2024'])).toEqual({ kind: 'known', format: 'DMY' });
    expect(detectDateFormat(['12/25/2024'])).toEqual({ kind: 'known', format: 'MDY' });
    expect(detectDateFormat(['2024-12-25'])).toEqual({ kind: 'known', format: 'YMD' });
  });

  it('is ambiguous when every day is 12 or less', () => {
    expect(detectDateFormat(['01/02/2024', '03/04/2024']).kind).toBe('ambiguous');
    expect(parseDate('01/02/2024', 'DMY')).toEqual({ kind: 'ok', iso: '2024-02-01' });
    expect(parseDate('01/02/2024', 'MDY')).toEqual({ kind: 'ok', iso: '2024-01-02' });
  });

  it('turns a Buddhist year into a Gregorian one', () => {
    expect(parseDate('25/12/2567', 'DMY')).toEqual({ kind: 'ok', iso: '2024-12-25' });
  });

  it('reads Excel serials and Date cells (UTC midnight)', () => {
    expect(parseDate(45292, 'DMY')).toEqual({ kind: 'ok', iso: '2024-01-01' });
    expect(parseDate(new Date(Date.UTC(2024, 5, 30)), 'DMY')).toEqual({ kind: 'ok', iso: '2024-06-30' });
  });

  it('rejects impossible dates and reports empty', () => {
    expect(parseDate('31/02/2024', 'DMY').kind).toBe('invalid');
    expect(parseDate('abc', 'DMY').kind).toBe('invalid');
    expect(parseDate('', 'DMY').kind).toBe('empty');
  });
});

describe('numbers', () => {
  it('handles thousands separators and decimal marks', () => {
    expect(parseNumber('1,234.50', '.')).toMatchObject({ kind: 'ok' });
    expect((parseNumber('1,234.50', '.') as { value: { toFixed(): string } }).value.toFixed()).toBe('1234.5');
    expect((parseNumber('1.234,50', ',') as { value: { toFixed(): string } }).value.toFixed()).toBe('1234.5');
  });

  it('reads parentheses as negative', () => {
    expect((parseNumber('(12.30)', '.') as { value: { toFixed(): string } }).value.toFixed()).toBe('-12.3');
  });

  it('keeps JS numbers exact via their shortest text', () => {
    expect((parseNumber(0.1, '.') as { value: { toFixed(): string } }).value.toFixed()).toBe('0.1');
  });

  it('rejects text and reports empty', () => {
    expect(parseNumber('abc', '.').kind).toBe('invalid');
    expect(parseNumber(null, '.').kind).toBe('empty');
  });

  it('detects the decimal mark from samples', () => {
    expect(detectDecimal(['1.234,50', '2,5'])).toBe(',');
    expect(detectDecimal(['1,234.50', '2.5'])).toBe('.');
  });
});

describe('side words', () => {
  it('knows English and Thai words and leaves unknown ones to the user', () => {
    expect(guessSide('Buy')).toBe('BUY');
    expect(guessSide('B.')).toBe('BUY');
    expect(guessSide('ซื้อ')).toBe('BUY');
    expect(guessSide('SELL')).toBe('SEL');
    expect(guessSide('ขาย')).toBe('SEL');
    expect(guessSide('Dividend')).toBe('SKIP');
    expect(guessSide('transfer')).toBeUndefined();
  });

  it('lists distinct values with counts and keeps earlier choices', () => {
    const values = distinctSides(['Buy', 'buy', 'Sell', 'xfer']);
    expect(values.map((v) => [v.key, v.count])).toEqual([
      ['buy', 2],
      ['sell', 1],
      ['xfer', 1],
    ]);
    expect(defaultSideMap(values, { xfer: 'ADJ' })).toEqual({ buy: 'BUY', sell: 'SEL', xfer: 'ADJ' });
  });
});

describe('setup helpers', () => {
  it('assigns a field to one column and a column to one field', async () => {
    const { assignColumn, fieldOfColumn, missingRequired, sampleValues, firstNonEmptyRow } =
      await import('@/features/import/spreadsheet/setup');
    const m = assignColumn({ symbol: 0, units: 1 }, 1, 'symbol');
    expect(m).toEqual({ symbol: 1 });
    expect(assignColumn(m, 1, undefined)).toEqual({});
    expect(fieldOfColumn({ price: 2 }, 2)).toBe('price');
    expect(missingRequired({ symbol: 0 })).toEqual(['tradeDate', 'side', 'units', 'price', 'currency']);
    expect(sampleValues([[''], ['a'], ['b'], ['c'], ['d']], 0)).toEqual(['a', 'b', 'c']);
    expect(firstNonEmptyRow([[null, ''], ['x']])).toBe(1);
  });
});
