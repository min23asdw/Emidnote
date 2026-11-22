import { describe, expect, it } from 'vitest';
import type { PerfTrade } from '@/domain/performance';
import { exchangesOf } from '@/features/experimental/perfJob';
import { seriesKey } from '@/features/experimental/priceKey';

const trade = (symbol: string, date: string, mic?: string): PerfTrade => ({
  date,
  symbol,
  ...(mic ? { mic } : {}),
  type: 'BUY',
  units: 1,
  flowTHB: 1,
  flowUSD: 1,
  price: 1,
});

describe('exchangesOf', () => {
  it('maps each ticker to its exchanges, the newest trade first', () => {
    const m = exchangesOf([
      trade('DUAL', '2026-01-05', 'XNYS'),
      trade('DUAL', '2026-03-02', 'XNAS'),
      trade('VOO', '2026-02-02', 'ARCX'),
      trade('IVV', '2026-02-02', 'BATS'),
      trade('NOMIC', '2026-02-02'),
    ]);
    expect(m.get('DUAL')).toEqual(['NASDAQ', 'NYSE']);
    expect(m.get('VOO')).toEqual(['NYSE']);
    expect(m.get('IVV')).toEqual(['CBOE']);
    expect(m.get('NOMIC')).toEqual([undefined]);
  });
});

describe('seriesKey', () => {
  it('keeps the ticker-only key the dashboard reads and adds the exchange after it', () => {
    expect(seriesKey('AAPL', 'none')).toBe('AAPL|none');
    expect(seriesKey('AAPL', 'none', 'NASDAQ')).toBe('AAPL|none|NASDAQ');
  });
});
