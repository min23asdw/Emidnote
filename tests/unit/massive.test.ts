import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BulkError,
  bulkWeekly,
  bulkWeeks,
  closeDays,
  newYorkDate,
  parseGrouped,
  withinPlan,
} from '@/features/experimental/massive';

describe('parseGrouped', () => {
  it('maps each ticker to its close, dropping bad closes', () => {
    const m = parseGrouped(200, {
      results: [
        { T: 'A', c: 1.5 },
        { T: 'B', c: 0 },
      ],
    });
    expect([...m]).toEqual([['A', 1.5]]);
  });

  it('a shut market day is empty', () => {
    expect(parseGrouped(200, { resultsCount: 0 }).size).toBe(0);
  });

  it.each([
    [401, 'KEY'],
    [429, 'LIMIT'],
    [403, 'UNAVAILABLE'],
    [500, 'BAD_RESPONSE'],
  ])('HTTP %i is %s', (status, kind) => {
    expect(() => parseGrouped(status, {})).toThrow(expect.objectContaining({ kind }));
  });

  it('an unexpected body is BAD_RESPONSE', () => {
    expect(() => parseGrouped(200, { results: 'x' })).toThrow(BulkError);
  });
});

describe('dates', () => {
  it('New York is behind Bangkok', () => {
    expect(newYorkDate(new Date('2026-11-14T03:00:00Z'))).toBe('2026-11-13');
  });

  it('close days run Friday back to Monday, before today in New York', () => {
    expect(closeDays('2026-11-09', '2026-11-20')).toEqual([
      '2026-11-13',
      '2026-11-12',
      '2026-11-11',
      '2026-11-10',
      '2026-11-09',
    ]);
    expect(closeDays('2026-11-09', '2026-11-11')).toEqual(['2026-11-10', '2026-11-09']);
    expect(closeDays('2026-11-09', '2026-11-09')).toEqual([]);
  });

  it('the free plan covers about two years', () => {
    expect(withinPlan('2025-01-06', '2026-11-13')).toBe(true);
    expect(withinPlan('2024-11-04', '2026-11-13')).toBe(false);
  });

  it('weeks span every want', () => {
    expect(
      bulkWeeks([
        { symbol: 'A', start: '2026-10-26', through: '2026-11-02' },
        { symbol: 'B', start: '2026-11-02', through: '2026-11-09' },
      ]),
    ).toEqual(['2026-10-26', '2026-11-02', '2026-11-09']);
    expect(bulkWeeks([])).toEqual([]);
  });

  it('weeks no want needs are not asked for', () => {
    expect(
      bulkWeeks([
        { symbol: 'A', start: '2026-09-07', through: '2026-09-14' },
        { symbol: 'B', start: '2026-11-02', through: '2026-11-09' },
      ]),
    ).toEqual(['2026-09-07', '2026-09-14', '2026-11-02', '2026-11-09']);
  });
});

describe('bulkWeekly', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** Grouped answers per day; a day not listed is a holiday (empty). */
  function stub(byDay: Record<string, Record<string, number>>) {
    const days: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: URL) => {
        const day = url.pathname.split('/').at(-1)!;
        days.push(day);
        expect(url.searchParams.get('adjusted')).toBe('false');
        const results = Object.entries(byDay[day] ?? {}).map(([T, c]) => ({ T, c }));
        return { status: 200, json: async () => ({ results }) } as Response;
      }),
    );
    return days;
  }

  it('a Friday holiday falls back to Thursday; a ticker missing from a week is left out', async () => {
    const days = stub({
      '2026-11-06': { A: 1, B: 2 },
      '2026-11-12': { A: 3 },
    });
    const out = await bulkWeekly(
      [
        { symbol: 'A', start: '2026-11-02', through: '2026-11-09' },
        { symbol: 'B', start: '2026-11-02', through: '2026-11-09' },
      ],
      { apiKey: 'k', todayNY: '2026-11-20' },
    );
    expect(days).toEqual(['2026-11-06', '2026-11-13', '2026-11-12']);
    expect(out.get('A')).toEqual([
      ['2026-11-02', 1],
      ['2026-11-09', 3],
    ]);
    expect(out.has('B')).toBe(false);
  });

  it('a week with no day served yet has no row', async () => {
    stub({ '2026-11-06': { A: 1 } });
    const out = await bulkWeekly([{ symbol: 'A', start: '2026-11-02', through: '2026-11-09' }], {
      apiKey: 'k',
      todayNY: '2026-11-09',
    });
    expect(out.get('A')).toEqual([['2026-11-02', 1]]);
  });
});
