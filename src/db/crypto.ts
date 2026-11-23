/**
 * Passphrase encryption for `.emidnote` backups (spec §9.5): PBKDF2-SHA256 (600,000 iterations, as the vault) derives
 * an AES-GCM 256 key. File layout: "EMIDNOTE" | version 1 | iterations (u32 BE) | salt 16 | iv 12 | ciphertext.
 * WebCrypto only — works in browsers, workers and Node ≥ 20.
 */
export const MAGIC = new TextEncoder().encode('EMIDNOTE');
export const PBKDF2_ITERATIONS = 600_000;
/** Shortest backup passphrase. The file is guarded by this alone once it leaves the device. */
export const MIN_BACKUP_PASSPHRASE = 8;
/**
 * The most iterations a file may ask for. The count is read from the file, so a damaged or hostile one could
 * otherwise keep "open file" busy for hours; this is 3× what we write, and older files (310,000) stay readable.
 */
export const MAX_READ_ITERATIONS = 2_000_000;
const VERSION = 1;
const SALT = 16;
const IV = 12;
const HEADER = MAGIC.length + 1 + 4 + SALT + IV;

export class PassphraseError extends Error {
  constructor(readonly reason: 'NEED' | 'INCORRECT') {
    super(`passphrase ${reason.toLowerCase()}`);
    this.name = 'PassphraseError';
  }
}

export function isEncrypted(bytes: Uint8Array): boolean {
  return bytes.length >= HEADER && MAGIC.every((b, i) => bytes[i] === b);
}

/** Whether an encrypted file's header is one we write: our version and a sane iteration count. Checked on pick. */
export function isReadableHeader(bytes: Uint8Array): boolean {
  if (!isEncrypted(bytes) || bytes[MAGIC.length] !== VERSION) return false;
  const iterations = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(MAGIC.length + 1);
  return iterations >= 1 && iterations <= MAX_READ_ITERATIONS;
}

const normalize = (p: string): string => p.normalize('NFKC');

async function deriveKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptBytes(
  plain: Uint8Array<ArrayBuffer>,
  passphrase: string,
  iterations = PBKDF2_ITERATIONS,
): Promise<Uint8Array<ArrayBuffer>> {
  if (passphrase.length < MIN_BACKUP_PASSPHRASE) throw new Error('backup passphrase too short');
  const salt = crypto.getRandomValues(new Uint8Array(SALT));
  const iv = crypto.getRandomValues(new Uint8Array(IV));
  const key = await deriveKey(normalize(passphrase), salt, iterations);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
  const out = new Uint8Array(HEADER + ct.length);
  out.set(MAGIC, 0);
  out[MAGIC.length] = VERSION;
  new DataView(out.buffer).setUint32(MAGIC.length + 1, iterations);
  out.set(salt, MAGIC.length + 5);
  out.set(iv, MAGIC.length + 5 + SALT);
  out.set(ct, HEADER);
  return out;
}

/** Throws PassphraseError('INCORRECT') when the passphrase is wrong (AES-GCM authentication fails). */
export async function decryptBytes(data: Uint8Array, passphrase: string): Promise<Uint8Array<ArrayBuffer>> {
  if (!isReadableHeader(data)) throw new Error('not an EmidNote encrypted backup');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const iterations = view.getUint32(MAGIC.length + 1);
  const salt = data.slice(MAGIC.length + 5, MAGIC.length + 5 + SALT);
  const iv = data.slice(MAGIC.length + 5 + SALT, HEADER);
  const body = data.slice(HEADER);
  // New files use the NFKC form; files written before that used the passphrase as typed, so retry with it.
  const candidates = [...new Set([normalize(passphrase), passphrase])];
  for (const candidate of candidates) {
    const key = await deriveKey(candidate, salt, iterations);
    try {
      return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, body));
    } catch {
      // wrong key: try the next form
    }
  }
  throw new PassphraseError('INCORRECT');
}
