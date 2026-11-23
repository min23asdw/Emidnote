import type { EmidDB } from './dexie';
import { blobBytes, isSealedBlob, sealBlob } from './blobCrypto';
import { openJson, sealJson, setVaultKeys, vaultKeys, type VaultKeys } from './vault';
import { bytesToBase64, base64ToBytes } from '@/lib/base64';

/**
 * Turning encryption at rest on and off, and unlocking (spec §9.3).
 *
 * Key: the passphrase (Unicode NFKC, so a Thai passphrase typed on another keyboard still matches) goes through
 * PBKDF2-SHA256, 600,000 iterations (OWASP 2023), to one 256-bit master; HKDF-SHA256 then derives separate keys for
 * records and for PDFs. Deriving 512 bits straight from PBKDF2 would let an attacker test a guess on the first block
 * alone, at half the defender's cost (security review). Only a salt, the iteration count and a sealed check value
 * are stored (kv `vault`, kept in the clear); the keys never leave memory.
 *
 * `state` makes both directions resumable: a crash half-way leaves rows of both kinds, which reads accept, and the
 * next unlock finishes the job. Switching runs under a Web Lock so two tabs can't switch at once.
 */

export const VAULT_KEY = 'vault';
const CHECK = 'emidnote-vault-ok';
export const MIN_PASSPHRASE = 8;
const VAULT_ITERATIONS = 600_000;

const VAULT_STATES = ['ENCRYPTING', 'READY', 'DECRYPTING'] as const;

export interface VaultMeta {
  version: 2;
  salt: string;
  iterations: number;
  check: string;
  state: (typeof VAULT_STATES)[number];
}

/**
 * Checked by hand rather than with zod: this runs on every start to learn whether the vault is locked, and the zod
 * schema alone pulled the whole library into the first download. Only the known fields are kept.
 */
/** A tampered kv row must not make every start hang in PBKDF2. */
const MAX_VAULT_ITERATIONS = 10_000_000;

function parseVaultMeta(v: unknown): VaultMeta | null {
  if (typeof v !== 'object' || v === null) return null;
  const { version, salt, iterations, check, state } = v as Record<string, unknown>;
  const ok =
    version === 2 &&
    typeof salt === 'string' &&
    typeof iterations === 'number' &&
    Number.isInteger(iterations) &&
    iterations >= 100_000 &&
    iterations <= MAX_VAULT_ITERATIONS &&
    typeof check === 'string' &&
    VAULT_STATES.includes(state as VaultMeta['state']);
  return ok ? { version, salt, iterations, check, state: state as VaultMeta['state'] } : null;
}

export type Progress = (done: number, total: number) => void;

export interface SwitchOptions {
  onProgress?: Progress;
  /**
   * Called once the vault row says a switch is under way, before any row is rewritten. The UI tells other tabs to
   * reload then: they come back locked, so none of them writes a plain row (or an old copy) into the rewrite.
   */
  onStarted?: () => void;
}

/** The vault row exists but can't be read (a hand edit, a damaged profile): the data can't be opened safely. */
export class VaultCorruptError extends Error {
  constructor() {
    super('the encryption record is damaged');
    this.name = 'VaultCorruptError';
  }
}

export async function readVaultMeta(db: EmidDB): Promise<VaultMeta | null> {
  const row = await db.kv.get(VAULT_KEY);
  if (!row) return null;
  const meta = parseVaultMeta(row.value);
  if (!meta) throw new VaultCorruptError();
  return meta;
}

export const normalizePassphrase = (p: string): string => p.normalize('NFKC');

export async function deriveKeys(passphrase: string, salt: Uint8Array, iterations: number): Promise<VaultKeys> {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(normalizePassphrase(passphrase)), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const master = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as Uint8Array<ArrayBuffer>, iterations },
    base,
    256,
  );
  const hkdf = await crypto.subtle.importKey('raw', master, 'HKDF', false, ['deriveBits', 'deriveKey']);
  const info = (label: string) => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: enc.encode(label) });
  const record = new Uint8Array(await crypto.subtle.deriveBits(info('emidnote/vault/record'), hkdf, 256));
  const blob = await crypto.subtle.deriveKey(
    info('emidnote/vault/pdf'),
    hkdf,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  return { record, blob };
}

async function writeMeta(db: EmidDB, meta: VaultMeta): Promise<void> {
  await db.kv.put({ key: VAULT_KEY, value: meta });
}

/** One switch at a time across tabs (Web Locks; same-origin, nothing leaves the device). */
async function withVaultLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = (globalThis.navigator as Navigator | undefined)?.locks;
  return locks ? locks.request('emidnote-vault', fn) : fn();
}

/**
 * Rows per write: small enough that sealing one batch never blocks the page for long (20,000 rows froze it ~1 s).
 * Documents go in smaller batches: each may carry a PDF that is read whole while it is converted.
 */
const BATCH = 500;
const DOC_BATCH = 25;
const breathe = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * Rewrites every row so the middleware seals (or, while decrypting, clears) it. PDFs are converted first (async,
 * outside any transaction), then rows are written in batches, each its own transaction, with a pause between them.
 */
async function rewriteAll(db: EmidDB, pdf: (b: Blob) => Promise<Blob>, onProgress?: Progress): Promise<void> {
  const tables = db.tables;
  let done = 0;
  for (const table of tables) {
    const rows = ((await table.toArray()) as Record<string, unknown>[]).filter(
      (r) => !(table.name === 'kv' && r['key'] === VAULT_KEY),
    );
    const size = table.name === 'documents' ? DOC_BATCH : BATCH;
    for (let i = 0; i < rows.length; i += size) {
      const batch = rows.slice(i, i + size);
      const next =
        table.name === 'documents'
          ? await Promise.all(
              batch.map(async (r) => (r['bytes'] instanceof Blob ? { ...r, bytes: await pdf(r['bytes']) } : r)),
            )
          : batch;
      await table.bulkPut(next);
      await breathe();
    }
    onProgress?.(++done, tables.length);
  }
}

/** Seal every row with a new passphrase. Throws if already on. */
export async function enableEncryption(db: EmidDB, passphrase: string, opts: SwitchOptions = {}): Promise<void> {
  if (normalizePassphrase(passphrase).length < MIN_PASSPHRASE) throw new Error('passphrase too short');
  await withVaultLock(async () => {
    // Checked inside the lock: another tab may have switched on meanwhile.
    if (await readVaultMeta(db)) throw new Error('encryption is already on');
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const keys = await deriveKeys(passphrase, salt, VAULT_ITERATIONS);
    const meta: VaultMeta = {
      version: 2,
      salt: bytesToBase64(salt),
      iterations: VAULT_ITERATIONS,
      check: bytesToBase64(sealJson(CHECK, keys.record, CHECK)),
      state: 'ENCRYPTING',
    };
    // The meta row goes first: if the tab dies half-way, the next start asks for the passphrase and finishes.
    await writeMeta(db, meta);
    setVaultKeys(keys);
    opts.onStarted?.();
    await encryptRest(db, keys, opts.onProgress);
    await writeMeta(db, { ...meta, state: 'READY' });
  });
}

async function encryptRest(db: EmidDB, keys: VaultKeys, onProgress?: Progress): Promise<void> {
  await rewriteAll(db, async (b) => (isSealedBlob(b) ? b : sealBlob(b, keys.blob!)), onProgress);
}

async function decryptRest(db: EmidDB, keys: VaultKeys, onProgress?: Progress): Promise<void> {
  await rewriteAll(
    db,
    async (b) => (isSealedBlob(b) ? new Blob([await blobBytes(b, keys.blob)], { type: 'application/pdf' }) : b),
    onProgress,
  );
}

/**
 * Checks the passphrase and keeps the keys in memory; finishes an interrupted switch. False = wrong passphrase.
 * After it, the vault may be gone (an interrupted switch-off was finished): ask `readVaultMeta` again.
 */
export async function unlock(db: EmidDB, passphrase: string, onProgress?: Progress): Promise<boolean> {
  const meta = await readVaultMeta(db);
  if (!meta) return true;
  const keys = await deriveKeys(passphrase, base64ToBytes(meta.salt), meta.iterations);
  try {
    if (openJson<string>(base64ToBytes(meta.check), keys.record, CHECK) !== CHECK) return false;
  } catch {
    return false;
  }
  if (meta.state === 'READY') {
    setVaultKeys(keys);
    return true;
  }
  await withVaultLock(async () => {
    const now = await readVaultMeta(db); // another tab may have finished it meanwhile
    if (now?.state === 'DECRYPTING') {
      setVaultKeys(keys, false);
      await finishDecrypt(db, keys, onProgress);
      return;
    }
    setVaultKeys(keys);
    if (now?.state === 'ENCRYPTING') {
      await encryptRest(db, keys, onProgress);
      await writeMeta(db, { ...now, state: 'READY' });
    }
  });
  return true;
}

async function finishDecrypt(db: EmidDB, keys: VaultKeys, onProgress?: Progress): Promise<void> {
  await decryptRest(db, keys, onProgress);
  await db.kv.delete(VAULT_KEY);
  setVaultKeys(null);
}

/** Write every row back in the clear and forget the passphrase. Needs the app unlocked. */
export async function disableEncryption(db: EmidDB, opts: SwitchOptions = {}): Promise<void> {
  await withVaultLock(async () => {
    const meta = await readVaultMeta(db);
    const keys = vaultKeys();
    if (!meta) return;
    if (!keys) throw new Error('unlock first');
    await writeMeta(db, { ...meta, state: 'DECRYPTING' });
    setVaultKeys(keys, false);
    opts.onStarted?.();
    await finishDecrypt(db, keys, opts.onProgress);
  });
}
