import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type EmidDB } from '@/db/dexie';
import {
  disableEncryption,
  enableEncryption,
  readVaultMeta,
  unlock,
  VAULT_KEY,
  VaultCorruptError,
} from '@/db/encryption';
import { SEALED } from '@/db/encryptionMiddleware';
import { blobBytes, BLOB_TYPE } from '@/db/blobCrypto';
import { LockedError, setVaultKeys, vaultKeys } from '@/db/vault';
import type { SourceDocument } from '@/domain/types';
import { tx } from './domain.helpers';
import { backupFile, exportBackup, hashDatabase, readBackupFile, restoreBackup } from '@/db/backup';
import { base64ToBytes } from '@/lib/base64';

/** Spec §13 M8: lock/unlock works, and the data in IndexedDB can't be read while encryption is on. */

const PASS = 'correct horse battery staple';
const PDF = new TextEncoder().encode('%PDF-1.7 synthetic test bytes');
const NAME = 'Dime_monthly_statement_123456_092025.pdf'; // the account number is in real file names

let db: EmidDB;
let name: string;

function doc(): SourceDocument {
  return {
    id: 'a'.repeat(64),
    fileName: NAME,
    fileSize: PDF.length,
    bytes: new Blob([PDF], { type: 'application/pdf' }),
    docKey: 'INV-1',
    importedAt: '2026-10-05T00:00:00.000Z',
    importBatchId: 'b1',
    docType: 'OFFSHORE_CONFIRMATION_NOTE',
    parserId: 'dime.offshore.cn@1',
    parserVersion: 1,
    parseStatus: 'parsed',
    encrypted: true,
    pageCount: 2,
    taxInvoiceNo: 'INV-1',
    validation: { issues: [] },
    status: 'OK',
  } as unknown as SourceDocument;
}

async function seedPlain() {
  await db.documents.put(doc());
  await db.transactions.put({
    ...tx({ date: '2025-03-04', type: 'BUY', symbol: 'AAPL', units: '1.2345678', gross: ['987.65', '33580.10'] }),
    documentId: 'a'.repeat(64),
  });
  await db.cash.put({
    id: 'c1',
    date: '2025-06-01',
    kind: 'USD_TO_THB',
    amountUSD: '4321.09',
    fx: '35',
    isRemittanceToThailand: true,
    source: 'MANUAL',
    note: 'ค่าเทอมลูก',
  });
  await db.kv.put({ key: 'tax.settings', value: { pre2024USD: '7777.77' } });
}

/** Every stored row, read with the raw IndexedDB API (no Dexie, no middleware), as text. */
async function rawDump(): Promise<string> {
  const idb = await new Promise<IDBDatabase>((res, rej) => {
    const r = indexedDB.open(name);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const stores = [...idb.objectStoreNames];
  const t = idb.transaction(stores, 'readonly');
  const all = await Promise.all(
    stores.map(
      (s) =>
        new Promise<unknown[]>((res) => {
          const r = t.objectStore(s).getAll();
          r.onsuccess = () => res(r.result);
        }),
    ),
  );
  idb.close();
  return JSON.stringify(all, (_k, v) =>
    v instanceof Uint8Array ? `<${v.length} bytes>` : v instanceof Blob ? `<blob ${v.type}>` : v,
  );
}

beforeEach(async () => {
  name = `enc-${Math.random().toString(36).slice(2)}`;
  db = openDb(name);
  setVaultKeys(null);
  await seedPlain();
});

afterEach(async () => {
  setVaultKeys(null);
  db.close();
  await db.delete();
});

describe('encryption at rest (spec §9.3)', () => {
  it('leaves no amount, name or note readable in IndexedDB once on', async () => {
    const before = await rawDump();
    for (const secret of ['987.65', '4321.09', '7777.77', NAME, 'ค่าเทอมลูก']) expect(before).toContain(secret);

    await enableEncryption(db, PASS);
    const after = await rawDump();
    for (const secret of ['987.65', '33580.10', '1.2345678', '4321.09', '7777.77', NAME, 'ค่าเทอมลูก', 'PDF-1.7'])
      expect(after).not.toContain(secret);
    expect(after).toContain(SEALED);
    expect(after).toContain(`<blob ${BLOB_TYPE}>`);
    // Index fields stay in the clear so queries keep working (spec §9.3).
    expect(after).toContain('AAPL');
    expect(after).not.toContain('1.2345678'); // not even inside the tradeKey index
    expect((await readVaultMeta(db))?.state).toBe('READY');

    // Unlocked: the app reads the same data as before, by key and by index.
    expect((await db.cash.get('c1'))?.amountUSD).toBe('4321.09');
    expect((await db.transactions.where('symbol').equals('AAPL').toArray())[0]?.gross.ccy).toBe('987.65');
    expect((await db.documents.toArray())[0]?.fileName).toBe(NAME);
    const stored = (await db.documents.get('a'.repeat(64)))!.bytes!;
    expect(new Uint8Array(await blobBytes(stored, vaultKeys()!.blob))).toEqual(PDF);
  });

  it('locks: nothing reads without the passphrase; a wrong one is refused, the right one opens', async () => {
    await enableEncryption(db, PASS);
    setVaultKeys(null); // what a reload does
    await expect(db.cash.get('c1')).rejects.toBeInstanceOf(LockedError);
    await expect(db.transactions.toArray()).rejects.toBeInstanceOf(LockedError);
    // The vault record itself stays readable: it is how the app knows to ask.
    expect(await readVaultMeta(db)).not.toBeNull();

    expect(await unlock(db, 'wrong passphrase')).toBe(false);
    expect(vaultKeys()).toBeNull();
    expect(await unlock(db, PASS)).toBe(true);
    expect((await db.kv.get('tax.settings'))?.value).toEqual({ pre2024USD: '7777.77' });
  });

  it('new writes are sealed too, and turning it off writes everything back in the clear', async () => {
    await enableEncryption(db, PASS);
    await db.cash.put({
      id: 'c2',
      date: '2025-07-01',
      kind: 'THB_TO_USD',
      amountUSD: '5555.55',
      isRemittanceToThailand: false,
      source: 'MANUAL',
    });
    await db.audit.put({ id: 'x', at: '2026-10-05T00:00:00Z', action: 'NOTE', detail: 'secret detail' } as never);
    expect(await rawDump()).not.toContain('5555.55');
    expect(await rawDump()).not.toContain('secret detail');
    // Cursor-based reads (orderBy + reverse) decrypt too.
    expect((await db.audit.orderBy('at').reverse().toArray())[0]).toMatchObject({ detail: 'secret detail' });

    await disableEncryption(db);
    const plain = await rawDump();
    expect(plain).toContain('5555.55');
    expect(plain).toContain(NAME);
    expect(plain).not.toContain(SEALED);
    expect(plain).toContain('<blob application/pdf>');
    expect(await db.kv.get(VAULT_KEY)).toBeUndefined();
    expect(vaultKeys()).toBeNull();
    const stored = (await db.documents.get('a'.repeat(64)))!.bytes!;
    expect(new Uint8Array(await stored.arrayBuffer())).toEqual(PDF);
  });

  it('finishes an interrupted switch on the next unlock', async () => {
    await enableEncryption(db, PASS);
    // Simulate a crash while turning on: state still ENCRYPTING and one row written in the clear.
    const meta = (await readVaultMeta(db))!;
    await db.kv.put({ key: VAULT_KEY, value: { ...meta, state: 'ENCRYPTING' } });
    setVaultKeys(null);
    const raw = indexedDB.open(name);
    await new Promise<void>((res) => {
      raw.onsuccess = () => {
        const t = raw.result.transaction('cash', 'readwrite');
        t.objectStore('cash').put({
          id: 'c9',
          date: '2025-01-01',
          kind: 'INTEREST',
          amountUSD: '9999.99',
          isRemittanceToThailand: false,
          source: 'MANUAL',
        });
        t.oncomplete = () => {
          raw.result.close();
          res();
        };
      };
    });
    expect(await unlock(db, PASS)).toBe(true);
    expect((await readVaultMeta(db))?.state).toBe('READY');
    expect(await rawDump()).not.toContain('9999.99');
    expect((await db.cash.get('c9'))?.amountUSD).toBe('9999.99');
  });

  it('refuses a short passphrase and a second switch-on', async () => {
    await expect(enableEncryption(db, 'short')).rejects.toThrow();
    await expect(enableEncryption(db, '1234567')).rejects.toThrow('too short'); // 7 < 8
    expect(await readVaultMeta(db)).toBeNull(); // a refused switch-on leaves nothing behind
    expect(await rawDump()).not.toContain(SEALED);
    await enableEncryption(db, PASS);
    await expect(enableEncryption(db, PASS)).rejects.toThrow();
  });

  it('backups carry plain data and no vault; the fingerprint ignores encryption; restore seals again', async () => {
    const before = await hashDatabase(db);
    await enableEncryption(db, PASS);
    expect(await hashDatabase(db)).toBe(before);

    const backup = await exportBackup(db);
    expect((backup.tables.kv ?? []).some((r) => r.key === VAULT_KEY)).toBe(false);
    const marker = backup.tables.documents![0]!.bytes as { $blob: string; type: string };
    expect(marker.type).toBe('application/pdf');
    expect(base64ToBytes(marker.$blob)).toEqual(PDF);
    expect(JSON.stringify(backup)).toContain('4321.09');

    // Restore into another encrypted database: rows and the PDF come out sealed.
    const other = openDb(`${name}-b`);
    try {
      await restoreBackup(other, await readBackupFile(await backupFile(backup)));
      const dump = JSON.stringify(await other.table('cash').toCollection().primaryKeys());
      expect(dump).toContain('c1');
      const stored = (await other.documents.get('a'.repeat(64)))!.bytes!;
      expect(stored.type).toBe(BLOB_TYPE);
      expect(await hashDatabase(other)).toBe(before);
    } finally {
      other.close();
      await other.delete();
    }
  });

  it('a sealed value only opens in its own row (associated data)', async () => {
    await enableEncryption(db, PASS);
    await db.cash.put({
      id: 'c2',
      date: '2025-07-01',
      kind: 'THB_TO_USD',
      amountUSD: '1.00',
      isRemittanceToThailand: false,
      source: 'MANUAL',
    });
    // Copy c1's envelope into c2 with the raw API, as someone with write access to the profile could.
    await new Promise<void>((res) => {
      const r = indexedDB.open(name);
      r.onsuccess = () => {
        const t = r.result.transaction('cash', 'readwrite');
        const store = t.objectStore('cash');
        const get = store.get('c1');
        get.onsuccess = () => store.put({ ...get.result, id: 'c2' });
        t.oncomplete = () => {
          r.result.close();
          res();
        };
      };
    });
    await expect(db.cash.get('c2')).rejects.toThrow();
    expect((await db.cash.get('c1'))?.amountUSD).toBe('4321.09');
  });

  it('a Thai passphrase matches however SARA AM was typed (NFKC)', async () => {
    const composed = 'รหัสผ่านกำลังดี'; // U+0E33
    const decomposed = composed.replace('ำ', 'ํา');
    expect(decomposed).not.toBe(composed);
    await enableEncryption(db, composed);
    setVaultKeys(null);
    expect(await unlock(db, decomposed)).toBe(true);
  });

  it('a changed check value or salt in the vault record refuses even the right passphrase', async () => {
    await enableEncryption(db, PASS);
    setVaultKeys(null);
    const meta = (await readVaultMeta(db))!;
    const flipFirst = (b64: string) => (b64[0] === 'A' ? 'B' : 'A') + b64.slice(1);
    await db.kv.put({ key: VAULT_KEY, value: { ...meta, check: flipFirst(meta.check) } });
    expect(await unlock(db, PASS)).toBe(false);
    await db.kv.put({ key: VAULT_KEY, value: { ...meta, salt: flipFirst(meta.salt) } });
    expect(await unlock(db, PASS)).toBe(false);
    expect(vaultKeys()).toBeNull();
    await expect(db.cash.get('c1')).rejects.toBeInstanceOf(LockedError);
    await db.kv.put({ key: VAULT_KEY, value: meta });
    expect(await unlock(db, PASS)).toBe(true);
  });

  it('a stored record changed in IndexedDB is refused instead of read as other data', async () => {
    await enableEncryption(db, PASS);
    await new Promise<void>((res) => {
      const r = indexedDB.open(name);
      r.onsuccess = () => {
        const t = r.result.transaction('cash', 'readwrite');
        const store = t.objectStore('cash');
        const get = store.get('c1');
        get.onsuccess = () => {
          const row = get.result as Record<string, unknown>;
          const key = Object.keys(row).find((k) => row[k] instanceof Uint8Array)!;
          const bytes = (row[key] as Uint8Array).slice();
          bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 1;
          store.put({ ...row, [key]: bytes });
        };
        t.oncomplete = () => {
          r.result.close();
          res();
        };
      };
    });
    await expect(db.cash.get('c1')).rejects.toThrow();
  });

  it('a damaged vault record is reported, never read as "not encrypted"', async () => {
    await enableEncryption(db, PASS);
    await db.kv.put({ key: VAULT_KEY, value: { version: 2, salt: 42 } });
    await expect(readVaultMeta(db)).rejects.toBeInstanceOf(VaultCorruptError);
  });

  it('checks every field of the vault record and keeps only the known ones', async () => {
    const good = { version: 2, salt: 's', iterations: 600_000, check: 'c', state: 'READY' };
    const bad = [
      null,
      'vault',
      { ...good, version: 1 },
      { ...good, salt: 1 },
      { ...good, iterations: 99_999 },
      { ...good, iterations: 10_000_001 },
      { ...good, iterations: 100_000.5 },
      { ...good, iterations: '600000' },
      { ...good, check: undefined },
      { ...good, state: 'LOCKED' },
    ];
    for (const value of bad) {
      await db.kv.put({ key: VAULT_KEY, value });
      await expect(readVaultMeta(db)).rejects.toBeInstanceOf(VaultCorruptError);
    }
    await db.kv.put({ key: VAULT_KEY, value: { ...good, extra: true } });
    expect(await readVaultMeta(db)).toEqual(good);
  });

  it('refuses a binary field it does not know (it would be stored in the clear)', async () => {
    await enableEncryption(db, PASS);
    await expect(db.cash.put({ id: 'c3', blob: new Uint8Array([1]) } as never)).rejects.toThrow(/unexpected binary/);
  });
});
