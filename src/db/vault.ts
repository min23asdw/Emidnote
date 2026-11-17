import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { randomBytes } from '@noble/ciphers/utils.js';

/**
 * Encryption at rest (spec §9.3), the in-memory half. The key lives only here, in this realm's memory: closing the tab
 * or locking (which reloads) forgets it. Workers get their own copy with each request.
 *
 * Records are sealed **synchronously** (@noble/ciphers): the Dexie middleware runs inside IndexedDB transactions, and
 * awaiting WebCrypto there would let a transaction auto-commit half-way. The cipher is XChaCha20-Poly1305 rather than
 * spec §9.3's AES-GCM: same 256-bit key and authenticated encryption, about 3× faster in pure JS on small records
 * (noble's GCM rebuilds its key schedule and GHASH tables per call; DECISIONS M8), and its 24-byte nonce is safe to
 * pick at random for any number of rows. Large PDF bytes use WebCrypto AES-GCM, outside transactions (blobCrypto.ts).
 */

export class LockedError extends Error {
  constructor() {
    super('the database is encrypted and locked');
    this.name = 'LockedError';
  }
}

export interface VaultKeys {
  /** 256-bit key for records (raw bytes, for the synchronous XChaCha20-Poly1305 cipher). */
  record: Uint8Array;
  /** AES-256 key for stored PDFs (WebCrypto, non-extractable). Workers that never open PDFs get none. */
  blob?: CryptoKey;
}

let keys: VaultKeys | null = null;
/** Seal new writes. Off while encryption is being turned off, so rows are written back in the clear. */
let sealing = false;

export function setVaultKeys(next: VaultKeys | null, seal = next !== null): void {
  keys = next;
  sealing = seal && next !== null;
}

export const vaultKeys = (): VaultKeys | null => keys;
export const isSealing = (): boolean => sealing;

const NONCE = 24;
/** 2 = XChaCha20-Poly1305 (1 was AES-GCM during development; never released). */
const VERSION = 2;
const TAG = 16;

/** version (1 byte) | nonce (24) | ciphertext+tag */
export function sealBytes(plain: Uint8Array, key: Uint8Array, aad?: string): Uint8Array {
  const nonce = randomBytes(NONCE);
  const ct = xchacha20poly1305(key, nonce, aadBytes(aad)).encrypt(plain);
  const out = new Uint8Array(1 + NONCE + ct.length);
  out[0] = VERSION;
  out.set(nonce, 1);
  out.set(ct, 1 + NONCE);
  return out;
}

/** Throws when the key is wrong or the data was changed (Poly1305 authentication). */
export function openBytes(sealed: Uint8Array, key: Uint8Array, aad?: string): Uint8Array {
  if (sealed[0] !== VERSION || sealed.length < 1 + NONCE + TAG) throw new Error('unknown sealed format');
  return xchacha20poly1305(key, sealed.subarray(1, 1 + NONCE), aadBytes(aad)).decrypt(sealed.subarray(1 + NONCE));
}

const enc = new TextEncoder();
/**
 * Associated data binds a ciphertext to where it belongs (table and primary key), so sealed values can't be swapped
 * between rows by someone who can write to IndexedDB (security review).
 */
const aadBytes = (aad: string | undefined): Uint8Array | undefined => (aad === undefined ? undefined : enc.encode(aad));
const dec = new TextDecoder();

export const sealJson = (value: unknown, key: Uint8Array, aad?: string): Uint8Array =>
  sealBytes(enc.encode(JSON.stringify(value)), key, aad);

export const openJson = <T>(sealed: Uint8Array, key: Uint8Array, aad?: string): T =>
  JSON.parse(dec.decode(openBytes(sealed, key, aad))) as T;
