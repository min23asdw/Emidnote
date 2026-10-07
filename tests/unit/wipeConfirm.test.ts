import { describe, expect, it } from 'vitest';
import { isWipeConfirmed } from '@/lib/wipeConfirm';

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
});
