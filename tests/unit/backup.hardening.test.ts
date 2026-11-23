import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb, type EmidDB } from '@/db/dexie';
import { BackupFormatError, readBackupFile, restoreBackup } from '@/db/backup';
import { BLOB_TYPE } from '@/db/blobCrypto';
import { bytesToBase64 } from '@/lib/base64';
import { decryptBytes, encryptBytes, MIN_BACKUP_PASSPHRASE, PassphraseError } from '@/db/crypto';

let db: EmidDB;
let n = 0;
beforeEach(() => {
  db = openDb(`backup-hard-${n++}`);
});
afterEach(async () => {
  await db.delete();
});

const file = (tables: Record<string, unknown[]>): Uint8Array =>
  new TextEncoder().encode(
    JSON.stringify({ format: 'emidnote-backup', schemaVersion: 1, exportedAt: '2026-01-01T00:00:00Z', tables }),
  );
const cash = (id: string, extra: Record<string, unknown> = {}) => ({ id, amount: '1', ...extra });

describe('readBackupFile hardening', () => {
  it('rejects a row that carries __sealed', async () => {
    await expect(readBackupFile(file({ cash: [cash('c1', { __sealed: 'AAAA' })] }))).rejects.toBeInstanceOf(
      BackupFormatError,
    );
    await expect(readBackupFile(file({ kv: [{ key: 'k', __sealed: 'x' }] }))).rejects.toBeInstanceOf(BackupFormatError);
  });

  it('keeps the last of rows sharing a primary key, so restore into an empty db does not throw', async () => {
    const b = await readBackupFile(file({ cash: [cash('c1', { amount: '1' }), cash('c1', { amount: '2' })] }));
    expect(b.tables.cash).toHaveLength(1);
    expect(b.tables.cash![0]!.amount).toBe('2');
    await restoreBackup(db, b);
    expect(await db.table('cash').count()).toBe(1);
  });

  it('revives every blob as a pdf, never as the internal sealed type', async () => {
    const marker = { $blob: bytesToBase64(new Uint8Array([1, 2, 3])), type: BLOB_TYPE };
    const b = await readBackupFile(file({ cash: [cash('c1', { pdf: marker })] }));
    expect((b.tables.cash![0]!.pdf as Blob).type).toBe('application/pdf');
  });
});

describe('backup passphrase', () => {
  it('needs at least 8 characters to create a backup', async () => {
    expect(MIN_BACKUP_PASSPHRASE).toBe(8);
    await expect(encryptBytes(new Uint8Array(1), 'abcdefg', 1000)).rejects.toThrow('too short');
  });

  it('normalizes to NFKC when writing, and reads both normalized and legacy raw-passphrase files', async () => {
    const raw = 'ｐａｓｓｗｏｒｄ１'; // full-width: NFKC is "password1"
    const enc = await encryptBytes(new Uint8Array([9]), raw, 1000);
    expect(await decryptBytes(enc, 'password1')).toEqual(new Uint8Array([9]));
    expect(await decryptBytes(enc, raw)).toEqual(new Uint8Array([9]));
    await expect(decryptBytes(enc, 'nope-nope')).rejects.toBeInstanceOf(PassphraseError);
  });
});
