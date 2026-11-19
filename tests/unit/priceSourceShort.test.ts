import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import { priceSourceShort } from '@/features/dashboard/PriceSource';

const t = ((k: string, o?: Record<string, unknown>) => `${k}${o ? JSON.stringify(o) : ''}`) as unknown as TFunction;
const none = { market: 0, statement: 0, lastTrade: 0, marketAsOf: null, statementAsOf: null };

describe('priceSourceShort', () => {
  it('is null when nothing is held', () => {
    expect(priceSourceShort(none, 'en', t)).toBeNull();
  });

  it('names the source most positions use, with its date', () => {
    const s = priceSourceShort({ ...none, market: 48, marketAsOf: '2026-11-19' }, 'en', t)!;
    expect(s.startsWith('dash.price.short.market')).toBe(true);
    expect(s).not.toContain('more');
  });

  it('names only the main source when some positions are priced another way', () => {
    const s = priceSourceShort({ ...none, market: 48, lastTrade: 1, marketAsOf: '2026-11-19' }, 'en', t)!;
    expect(s.startsWith('dash.price.short.market')).toBe(true);
    expect(s).not.toContain('more');
  });

  it('falls back to the last trade price', () => {
    expect(priceSourceShort({ ...none, lastTrade: 3 }, 'en', t)).toBe('dash.price.short.lastTrade{"date":""}');
  });
});
