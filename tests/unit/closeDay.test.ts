import { describe, expect, it } from 'vitest';
import { lastCloseDay } from '@/features/experimental/closeDay';

describe('the day the newest weekly close stands for', () => {
  it('is the Friday once the week is over', () => {
    expect(lastCloseDay('2026-11-30', '2026-12-09')).toBe('2026-12-04');
  });

  it('is the day before the fetch while the week still runs', () => {
    // Week of Monday 7 Dec, fetched Wednesday 9 Dec: Tuesday's close.
    expect(lastCloseDay('2026-12-07', '2026-12-09')).toBe('2026-12-08');
  });

  it('steps back over the weekend to the Friday before', () => {
    // Fetched on Monday: the newest close is the previous Friday's.
    expect(lastCloseDay('2026-12-07', '2026-12-07')).toBe('2026-12-04');
    expect(lastCloseDay('2026-12-07', '2026-12-06')).toBe('2026-12-04');
  });

  it('is the Friday when fetched on the Saturday after', () => {
    expect(lastCloseDay('2026-12-07', '2026-12-12')).toBe('2026-12-11');
  });
});
