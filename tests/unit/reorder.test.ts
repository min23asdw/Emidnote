import { describe, expect, it } from 'vitest';
import { dropIndex, moveItem } from '@/features/transactions/reorder';

describe('moveItem', () => {
  it('moves an item down and up without touching the input', () => {
    const list = ['a', 'b', 'c', 'd'];
    expect(moveItem(list, 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveItem(list, 3, 1)).toEqual(['a', 'd', 'b', 'c']);
    expect(list).toEqual(['a', 'b', 'c', 'd']);
  });

  it('returns a copy for same or out-of-range indexes', () => {
    const list = ['a', 'b'];
    expect(moveItem(list, 1, 1)).toEqual(list);
    expect(moveItem(list, -1, 0)).toEqual(list);
    expect(moveItem(list, 0, 5)).toEqual(list);
  });
});

describe('dropIndex', () => {
  // Three rows, 40px each, starting at y=100: midpoints 120, 160, 200.
  const mids = [120, 160, 200];
  it('finds the slot under the pointer', () => {
    expect(dropIndex(mids, 0, 90)).toBe(0);
    expect(dropIndex(mids, 0, 165)).toBe(1);
    expect(dropIndex(mids, 0, 500)).toBe(2);
    expect(dropIndex(mids, 2, 125)).toBe(1);
    expect(dropIndex(mids, 2, 10)).toBe(0);
  });
});
