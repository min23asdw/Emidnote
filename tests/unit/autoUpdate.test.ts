import { afterEach, describe, expect, it } from 'vitest';
import {
  autoUpdateHeld,
  holdAutoUpdate,
  releaseAutoUpdate,
  shouldAutoUpdate,
} from '@/features/experimental/autoUpdate';
import type { PerfStatus } from '@/features/experimental/perfJobStore';

const ready = (over: Partial<Extract<PerfStatus, { kind: 'ready' }>> = {}): PerfStatus => ({
  kind: 'ready',
  result: null,
  analytics: null,
  requests: 0,
  seen: true,
  fromStore: true,
  stale: true,
  pending: 3,
  etaMin: 1,
  bulkError: null,
  tickerOnly: [],
  ...over,
});
const keys = { twelveKey: 'td', massiveKey: 'mk', consent: true };

describe('auto update on arrival', () => {
  it('updates stale stored prices when both keys are set and the user agreed', () => {
    expect(shouldAutoUpdate(ready(), keys)).toBe(true);
  });

  it.each([
    ['no Massive key', ready(), { ...keys, massiveKey: '  ' }],
    ['no Twelve Data key', ready(), { ...keys, twelveKey: '' }],
    ['no consent', ready(), { ...keys, consent: false }],
    ['already up to date', ready({ stale: false }), keys],
    ['just fetched (not from the store)', ready({ fromStore: false }), keys],
    [
      'a fetch running',
      { kind: 'loading', done: 0, total: 1, current: '', waitUntil: null, trail: [], preview: null } as PerfStatus,
      keys,
    ],
    ['after an error', { kind: 'error', error: 'LIMIT', message: '' } as PerfStatus, keys],
  ])('stays put with %s', (_, status, k) => {
    expect(shouldAutoUpdate(status, k)).toBe(false);
  });
});

describe('auto update after the user stops a fetch', () => {
  afterEach(() => releaseAutoUpdate());

  it('stays put while held: stopping redraws from the store, which is stale again', () => {
    expect(shouldAutoUpdate(ready(), keys, true)).toBe(false);
  });

  it('holds until the user starts a fetch themselves', () => {
    expect(autoUpdateHeld()).toBe(false);
    holdAutoUpdate();
    expect(autoUpdateHeld()).toBe(true);
    releaseAutoUpdate();
    expect(autoUpdateHeld()).toBe(false);
  });
});
