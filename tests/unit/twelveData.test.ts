import { describe, expect, it } from 'vitest';
import { mergeRows, parseResponse, planFetch, PriceError } from '@/features/experimental/twelveData';

describe('Twelve Data weekly closes', () => {
  it('reads closes oldest first, dropping unusable rows', () => {
    const rows = parseResponse({
      meta: { symbol: 'QQQ' },
      status: 'ok',
      values: [
        { datetime: '2026-10-26', close: '721.25' },
        { datetime: '2026-10-19', close: '704.40002' },
        { datetime: '2026-10-12', close: 'n/a' },
      ],
    });
    expect(rows).toEqual([
      ['2026-10-19', 704.40002],
      ['2026-10-26', 721.25],
    ]);
  });

  it.each([
    [401, 'KEY'],
    [429, 'LIMIT'],
    [400, 'NOT_FOUND'],
    [403, 'NOT_FOUND'],
    [500, 'BAD_RESPONSE'],
  ] as const)('maps error code %i to %s', (code, kind) => {
    const run = () => parseResponse({ status: 'error', code, message: 'x' });
    expect(run).toThrow(PriceError);
    try {
      run();
    } catch (e) {
      expect((e as PriceError).kind).toBe(kind);
    }
  });

  it('refuses anything else', () => {
    expect(() => parseResponse('<html>')).toThrow(PriceError);
  });
});

describe('stored weekly closes: what still needs a request', () => {
  const stored = {
    from: '2024-01-01',
    fetchedOn: '2026-10-20',
    rows: [
      ['2026-10-12', 10],
      ['2026-10-19', 11],
    ] as [string, number][],
  };
  const TODAY = '2026-10-28'; // a Wednesday

  it('fetches everything when nothing is stored, or the stored series starts too late', () => {
    expect(planFetch(undefined, '2024-01-01', TODAY, TODAY)).toEqual({ kind: 'fetch', start: '2024-01-01' });
    expect(planFetch(stored, '2023-06-05', TODAY, TODAY)).toEqual({ kind: 'fetch', start: '2023-06-05' });
  });

  it('asks a held ticker only for the weeks since the newest stored one, once a day', () => {
    expect(planFetch(stored, '2024-01-01', TODAY, TODAY)).toEqual({ kind: 'fetch', start: '2026-10-19' });
    expect(planFetch({ ...stored, fetchedOn: TODAY }, '2024-01-01', TODAY, TODAY)).toEqual({ kind: 'stored' });
  });

  it('never asks again for a ticker sold out in a week that is stored and over', () => {
    expect(planFetch(stored, '2024-01-01', '2026-10-21', TODAY)).toEqual({ kind: 'stored' });
    expect(planFetch({ ...stored, missing: true }, '2024-01-01', TODAY, TODAY)).toEqual({ kind: 'stored' });
  });

  it('replaces the newest stored week with its final close', () => {
    expect(
      mergeRows(
        stored.rows,
        [
          ['2026-10-19', 11.5],
          ['2026-10-26', 12],
        ],
        '2026-10-19',
      ),
    ).toEqual([
      ['2026-10-12', 10],
      ['2026-10-19', 11.5],
      ['2026-10-26', 12],
    ]);
  });
});
