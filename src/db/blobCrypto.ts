import { isSealing, vaultKeys } from './vault';

/**
 * The stored PDFs under encryption at rest (spec §9.3). They are large and rarely opened, so they are sealed with
 * WebCrypto (fast, native) before a write and opened only when a PDF is shown or re-read — never inside an IndexedDB
 * transaction, and never on the bulk document reads of the Transactions, Review or Dashboard pages.
 *
 * Layout: "EMIDBLOB" | version 1 | iv 12 | ciphertext+tag, as a Blob of type BLOB_TYPE.
 */

const MAGIC = new TextEncoder().encode('EMIDBLOB');
const IV = 12;
const HEADER = MAGIC.length + 1 + IV;
export const BLOB_TYPE = 'application/x-emidnote-sealed';

export const isSealedBlob = (b: Blob): boolean => b.type === BLOB_TYPE;

export async function sealBlob(plain: Blob, key: CryptoKey): Promise<Blob> {
  const iv = crypto.getRandomValues(new Uint8Array(IV));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, await plain.arrayBuffer()));
  const head = new Uint8Array(HEADER);
  head.set(MAGIC, 0);
  head[MAGIC.length] = 1;
  head.set(iv, MAGIC.length + 1);
  return new Blob([head, ct], { type: BLOB_TYPE });
}

/** The PDF bytes of a stored Blob, sealed or not. Sealed needs the key; a wrong key or tampering throws. */
export async function blobBytes(blob: Blob, key: CryptoKey | null | undefined): Promise<ArrayBuffer> {
  if (!isSealedBlob(blob)) return blob.arrayBuffer();
  if (!key) throw new Error('the stored PDF is encrypted and the app is locked');
  const data = new Uint8Array(await blob.arrayBuffer());
  if (!MAGIC.every((b, i) => data[i] === b) || data[MAGIC.length] !== 1) throw new Error('unknown sealed PDF');
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.slice(MAGIC.length + 1, HEADER) }, key, data.slice(HEADER));
}

/** A stored PDF as a plain PDF Blob, with this realm's key (backups, fingerprints, the PDF viewer). */
export async function plainBlob(b: Blob): Promise<Blob> {
  if (!isSealedBlob(b)) return b;
  return new Blob([await blobBytes(b, vaultKeys()?.blob)], { type: 'application/pdf' });
}

/** A PDF ready to store: sealed while encryption is on, else as is. Call before a write, never inside a transaction. */
export async function storeBlob(b: Blob): Promise<Blob> {
  const keys = vaultKeys();
  return keys?.blob && isSealing() && !isSealedBlob(b) ? sealBlob(b, keys.blob) : b;
}
