import { describe, expect, it } from 'vitest';
import { principalKind, thb, tidyNumber, usd } from '@/features/tax/ui';

describe('tax UI helpers (audit)', () => {
  it('puts the minus sign before the currency symbol', () => {
    expect(thb('-100000')).toBe('-฿100,000.00');
    expect(usd('-1.5')).toBe('-$1.50');
    expect(thb('126.72')).toBe('฿126.72');
  });
  it('tidies what the typing filter lets through', () => {
    expect(tidyNumber('1.')).toBe('1');
    expect(tidyNumber('.5')).toBe('0.5');
    expect(tidyNumber('.')).toBe('');
    expect(tidyNumber('12.30')).toBe('12.30');
  });
});

describe('principalKind (M9)', () => {
  it('tells recorded, estimated and mixed principal apart', () => {
    expect(principalKind({ source: 'RECORDED', totalUSD: '100', estimatedUSD: '0' })).toBe('Recorded');
    expect(principalKind({ source: 'ESTIMATE', totalUSD: '100', estimatedUSD: '100' })).toBe('Estimated');
    expect(principalKind({ source: 'ESTIMATE', totalUSD: '100', estimatedUSD: '40' })).toBe('Mixed');
    expect(principalKind({ source: 'ESTIMATE', totalUSD: '0', estimatedUSD: '0' })).toBe('Recorded');
  });
});
