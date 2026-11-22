import { describe, expect, it } from 'vitest';
import { canonicalTradeKey } from '@/domain/tradeKey';

describe('canonicalTradeKey', () => {
  it('writes units and gross one way, whatever the source printed', () => {
    expect(canonicalTradeKey('147933|2024-10-28|BUY|QMMM|1.0000000|8.84')).toBe(
      canonicalTradeKey('147933|2024-10-28|BUY|QMMM|1|8.840'),
    );
    expect(canonicalTradeKey('627635|2025-08-29|BUY|NVDA|1.0000000|180.00')).toBe('627635|2025-08-29|BUY|NVDA|1|180');
  });

  it('keeps different numbers apart and leaves odd keys as they are', () => {
    expect(canonicalTradeKey('1|2025-01-01|BUY|A|1|180')).not.toBe(canonicalTradeKey('1|2025-01-01|BUY|A|1|180.01'));
    expect(canonicalTradeKey('sample-id')).toBe('sample-id');
    expect(canonicalTradeKey('1|2025-01-01|BUY|A|x|180')).toBe('1|2025-01-01|BUY|A|x|180');
  });
});
