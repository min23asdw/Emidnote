import { describe, expect, it } from 'vitest';
import { isWipeConfirmed, WIPE_WORD } from '@/lib/wipeConfirm';

describe('wipe confirmation word', () => {
  it('accepts DELETE however a phone keyboard capitalises or pads it', () => {
    expect(isWipeConfirmed('DELETE')).toBe(true);
    expect(isWipeConfirmed('Delete')).toBe(true);
    expect(isWipeConfirmed(' delete ')).toBe(true);
  });
  it('rejects anything else, including the old Thai word', () => {
    expect(isWipeConfirmed('')).toBe(false);
    expect(isWipeConfirmed('DELET')).toBe(false);
    expect(isWipeConfirmed('ลบ')).toBe(false);
  });
  it('is exactly the word: no letters added, dropped or spaced out', () => {
    expect(WIPE_WORD).toBe('DELETE');
    const greekEpsilon = 'DELETΕ';
    for (const typed of ['DELETEE', 'DE LETE', 'XDELETE', 'DELETE ME', 'delete.', 'D', greekEpsilon])
      expect(isWipeConfirmed(typed)).toBe(false);
    expect(isWipeConfirmed('\tdelete\n')).toBe(true);
  });
});

describe('wipe counts', () => {
  it('counts documents and transactions on a fresh database', async () => {
    const { countWipeTargets } = await import('@/app/wipe');
    expect(await countWipeTargets()).toEqual({ documents: 0, transactions: 0 });
  });
});
