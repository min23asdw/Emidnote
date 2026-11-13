import { describe, expect, it } from 'vitest';
import { openBytes, openJson, sealBytes, sealJson } from '@/db/vault';
import { blobBytes, BLOB_TYPE, isSealedBlob, sealBlob } from '@/db/blobCrypto';
import { decryptBytes, encryptBytes, isEncrypted, PassphraseError } from '@/db/crypto';
import { deriveKeys, MIN_PASSPHRASE, normalizePassphrase } from '@/db/encryption';

/** Negative cases for every cipher in the app: a wrong key, a changed byte or a shortened file must fail, never decode. */

const KEY = new Uint8Array(32).fill(7);
const OTHER_KEY = new Uint8Array(32).fill(8);
const PLAIN = new TextEncoder().encode('{"amountUSD":"4321.09"}');
const flip = (b: Uint8Array, i: number): Uint8Array => {
  const c = b.slice();
  c[i] = c[i]! ^ 0x01;
  return c;
};

describe('record cipher (XChaCha20-Poly1305)', () => {
  it('round-trips and writes version | 24-byte nonce | ciphertext + 16-byte tag', () => {
    const sealed = sealBytes(PLAIN, KEY, 'cash|c1');
    expect(sealed[0]).toBe(2);
    expect(sealed.length).toBe(1 + 24 + PLAIN.length + 16);
    expect(openBytes(sealed, KEY, 'cash|c1')).toEqual(PLAIN);
    expect(openJson(sealJson({ a: 'ไทย' }, KEY, 'x'), KEY, 'x')).toEqual({ a: 'ไทย' });
  });

  it('does not contain the plaintext and uses a fresh nonce each time', () => {
    const a = sealBytes(PLAIN, KEY);
    const b = sealBytes(PLAIN, KEY);
    expect(Buffer.from(a).toString('latin1')).not.toContain('4321.09');
    expect(a.subarray(1, 25)).not.toEqual(b.subarray(1, 25));
    expect(a).not.toEqual(b);
  });

  it('fails with a wrong key', () => {
    expect(() => openBytes(sealBytes(PLAIN, KEY), OTHER_KEY)).toThrow();
  });

  it('fails when any byte changes: the nonce, the ciphertext or the tag', () => {
    const sealed = sealBytes(PLAIN, KEY);
    for (const i of [1, 24, 25, 25 + PLAIN.length - 1, sealed.length - 1]) {
      expect(() => openBytes(flip(sealed, i), KEY)).toThrow();
    }
  });

  it('fails on a wrong version byte, a truncated value and an empty one', () => {
    const sealed = sealBytes(PLAIN, KEY);
    expect(() => openBytes(flip(sealed, 0), KEY)).toThrow('unknown sealed format');
    expect(() => openBytes(sealed.subarray(0, sealed.length - 1), KEY)).toThrow();
    expect(() => openBytes(sealed.subarray(0, 1 + 24 + 15), KEY)).toThrow('unknown sealed format');
    expect(() => openBytes(new Uint8Array(0), KEY)).toThrow();
  });

  it('is bound to its associated data: another row, or none, does not open it', () => {
    const sealed = sealBytes(PLAIN, KEY, 'cash|c1');
    expect(() => openBytes(sealed, KEY, 'cash|c2')).toThrow();
    expect(() => openBytes(sealed, KEY, 'kv|c1')).toThrow();
    expect(() => openBytes(sealed, KEY)).toThrow();
    expect(() => openBytes(sealBytes(PLAIN, KEY), KEY, 'cash|c1')).toThrow();
  });
});

describe('stored PDF cipher (AES-GCM)', () => {
  const pdf = () => new Blob([new TextEncoder().encode('%PDF-1.7 synthetic')], { type: 'application/pdf' });
  const key = async (fill: number) =>
    crypto.subtle.importKey('raw', new Uint8Array(32).fill(fill), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const bytesOf = async (b: Blob) => new Uint8Array(await b.arrayBuffer());
  const asBlob = (b: Uint8Array) => new Blob([b as Uint8Array<ArrayBuffer>], { type: BLOB_TYPE });

  it('round-trips, hides the content and is typed as sealed', async () => {
    const sealed = await sealBlob(pdf(), await key(1));
    expect(isSealedBlob(sealed)).toBe(true);
    expect(Buffer.from(await bytesOf(sealed)).toString('latin1')).not.toContain('PDF-1.7');
    expect(new TextDecoder().decode(await blobBytes(sealed, await key(1)))).toBe('%PDF-1.7 synthetic');
  });

  it('refuses a wrong key, a missing key and a locked app', async () => {
    const sealed = await sealBlob(pdf(), await key(1));
    await expect(blobBytes(sealed, await key(2))).rejects.toThrow();
    await expect(blobBytes(sealed, null)).rejects.toThrow(/locked/);
    await expect(blobBytes(sealed, undefined)).rejects.toThrow(/locked/);
  });

  it('refuses a changed byte in the header, the ciphertext or the tag, and a short blob', async () => {
    const sealed = await bytesOf(await sealBlob(pdf(), await key(1)));
    await expect(blobBytes(asBlob(flip(sealed, 0)), await key(1))).rejects.toThrow('unknown sealed PDF');
    await expect(blobBytes(asBlob(flip(sealed, 8)), await key(1))).rejects.toThrow('unknown sealed PDF'); // version
    for (const i of [9, 21, 22, sealed.length - 1]) {
      await expect(blobBytes(asBlob(flip(sealed, i)), await key(1))).rejects.toThrow();
    }
    await expect(blobBytes(asBlob(sealed.subarray(0, sealed.length - 1)), await key(1))).rejects.toThrow();
    await expect(blobBytes(asBlob(sealed.subarray(0, 10)), await key(1))).rejects.toThrow();
  });

  it('hands an unsealed blob back untouched, with or without a key', async () => {
    expect(new TextDecoder().decode(await blobBytes(pdf(), null))).toBe('%PDF-1.7 synthetic');
  });
});

describe('backup file cipher (PBKDF2 + AES-GCM)', () => {
  const ITER = 1000;
  const make = () => encryptBytes(PLAIN, 'correct horse', ITER);
  const HEADER = 8 + 1 + 4 + 16 + 12;

  it('lays out the header and hides the content', async () => {
    const enc = await make();
    expect(new TextDecoder().decode(enc.subarray(0, 8))).toBe('EMIDNOTE');
    expect(enc[8]).toBe(1);
    expect(new DataView(enc.buffer).getUint32(9)).toBe(ITER);
    expect(enc.length).toBe(HEADER + PLAIN.length + 16);
    expect(Buffer.from(enc).toString('latin1')).not.toContain('4321.09');
    expect(await decryptBytes(enc, 'correct horse')).toEqual(PLAIN);
  });

  it('two encryptions of the same data differ (fresh salt and iv)', async () => {
    const [a, b] = [await make(), await make()];
    expect(a.subarray(13, HEADER)).not.toEqual(b.subarray(13, HEADER));
  });

  it('fails when the salt, iv, ciphertext or tag is changed', async () => {
    const enc = await make();
    for (const i of [13, 28, 29, HEADER, enc.length - 1]) {
      await expect(decryptBytes(flip(enc, i), 'correct horse')).rejects.toBeInstanceOf(PassphraseError);
    }
  });

  it('fails when the file is cut short, and says the file is not ours when the header is damaged', async () => {
    const enc = await make();
    await expect(decryptBytes(enc.subarray(0, enc.length - 1), 'correct horse')).rejects.toBeInstanceOf(
      PassphraseError,
    );
    await expect(decryptBytes(enc.subarray(0, HEADER - 1), 'correct horse')).rejects.toThrow('not an EmidNote');
    await expect(decryptBytes(flip(enc, 0), 'correct horse')).rejects.toThrow('not an EmidNote');
    await expect(decryptBytes(flip(enc, 8), 'correct horse')).rejects.toThrow('not an EmidNote'); // version 0
    expect(isEncrypted(PLAIN)).toBe(false);
    expect(isEncrypted(enc.subarray(0, HEADER - 1))).toBe(false);
  });

  it('a wrong passphrase, differing only by case or a trailing space, is refused', async () => {
    const enc = await make();
    for (const p of ['Correct horse', 'correct horse ', 'correct hors', '']) {
      await expect(decryptBytes(enc, p)).rejects.toMatchObject({ name: 'PassphraseError', reason: 'INCORRECT' });
    }
  });

  it('a changed iteration count derives another key, so the file no longer opens', async () => {
    const enc = await make();
    const copy = enc.slice();
    new DataView(copy.buffer).setUint32(9, ITER + 1);
    await expect(decryptBytes(copy, 'correct horse')).rejects.toBeInstanceOf(PassphraseError);
  });
});

describe('vault passphrase', () => {
  it('needs 8 characters after NFKC, no fewer', () => {
    expect(MIN_PASSPHRASE).toBe(8);
    expect(normalizePassphrase('ﬁ１')).toBe('fi1'); // compatibility forms fold, as a keyboard difference would
  });

  it('derives separate record and PDF keys, and another passphrase or salt gives other keys', async () => {
    const salt = new Uint8Array(16).fill(3);
    const a = await deriveKeys('passphrase-one', salt, 1000);
    const again = await deriveKeys('passphrase-one', salt, 1000);
    const b = await deriveKeys('passphrase-two', salt, 1000);
    const c = await deriveKeys('passphrase-one', new Uint8Array(16).fill(4), 1000);
    const d = await deriveKeys('passphrase-one', salt, 1001);
    expect(a.record).toHaveLength(32);
    expect(again.record).toEqual(a.record);
    for (const other of [b, c, d]) expect(other.record).not.toEqual(a.record);
    // The PDF key is not the record key: a PDF sealed under one never opens under the other's material.
    const sealed = await sealBlob(new Blob(['x']), a.blob!);
    await expect(blobBytes(sealed, b.blob)).rejects.toThrow();
    expect(new TextDecoder().decode(await blobBytes(sealed, again.blob))).toBe('x');
  });
});
