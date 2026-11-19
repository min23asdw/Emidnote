import { describe, expect, it } from 'vitest';
import { dbVersion, reloadKind, sameData } from '@/workers/dashVersion';

describe('dashboard db version', () => {
  const v = dbVersion('1:2:3', 'tax1', 4);

  it('keeps the data, tax and colour parts apart', () => {
    expect(v).toBe('1:2:3|tax1|4');
  });

  it('re-reads only what changed', () => {
    expect(reloadKind(v, v)).toBe('none');
    expect(reloadKind(v, dbVersion('1:2:3', 'tax1', 5))).toBe('colors');
    // A Tax page autosave (tax year, settings) must not re-read every transaction and document.
    expect(reloadKind(v, dbVersion('1:2:3', 'tax2', 4))).toBe('tax');
    expect(reloadKind(v, dbVersion('1:2:3', 'tax2', 5))).toBe('tax');
    expect(reloadKind(v, dbVersion('1:2:4', 'tax1', 4))).toBe('all');
    expect(reloadKind('', v)).toBe('all');
  });

  it('data-only consumers (nav badge, Experimental) ignore tax and colour edits', () => {
    expect(sameData(v, dbVersion('1:2:3', 'tax9', 9))).toBe(true);
    expect(sameData(v, dbVersion('1:2:9', 'tax1', 4))).toBe(false);
  });
});
