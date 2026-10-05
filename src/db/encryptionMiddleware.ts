import type { DBCore, DBCoreCursor, DBCoreTable, DBCoreTableSchema, Middleware } from 'dexie';
import { isSealing, LockedError, openJson, sealJson, vaultKeys } from './vault';

/**
 * Dexie middleware for encryption at rest (spec §9.3). A sealed row keeps only its primary key and indexed fields in
 * the clear (dates, tickers, types, invoice and order references) so every query still works; everything else — the
 * amounts, units, file names, parsed rows, notes — is one sealed envelope in `__sealed` (vault.ts). Binary fields (the stored
 * PDF, already a WebCrypto ciphertext Blob when encryption is on) stay outside the envelope.
 *
 * Reads accept sealed and plain rows alike, so turning encryption on or off can be resumed after a crash.
 */

export const SEALED = '__sealed';
/** kv rows that must stay readable before unlocking. */
export const PLAIN_KV = new Set(['vault']);

type Row = Record<string, unknown>;

/**
 * Binary fields allowed outside the envelope, per table: only the stored PDF, which is already a WebCrypto ciphertext
 * Blob when encryption is on (blobCrypto.ts). Any other binary value would be stored in the clear, or lost by JSON,
 * so it is refused loudly instead (security review).
 */
const BINARY_FIELDS: Readonly<Record<string, readonly string[]>> = { documents: ['bytes'] };

const isBinary = (v: unknown): boolean =>
  v instanceof Uint8Array || v instanceof ArrayBuffer || (typeof Blob !== 'undefined' && v instanceof Blob);

/**
 * Indexed fields that are sealed anyway because they hold amounts: `tradeKey` is "order|date|type|symbol|units|price".
 * The app never queries it (rows are compared in memory, see reconcile.ts), so while encryption is on its index is
 * simply empty. Any new query on such a field must take it out of this list first.
 */
const SEALED_INDEXES: Readonly<Record<string, readonly string[]>> = { transactions: ['tradeKey'] };

/** How one table's rows are sealed: which fields stay clear, and the associated data binding a row to its place. */
export interface Codec {
  table: string;
  clear: ReadonlySet<string>;
  binary: ReadonlySet<string>;
  /** "table|primary key": a sealed value only opens in the row it was sealed for. */
  aad(row: Row): string;
}

const keyOf = (row: Row, keyPath: string | string[] | null): unknown =>
  keyPath === null ? null : Array.isArray(keyPath) ? keyPath.map((k) => row[k]) : row[keyPath];

export function codecOf(schema: DBCoreTableSchema): Codec {
  const clear = new Set<string>();
  const sealed = new Set(SEALED_INDEXES[schema.name] ?? []);
  for (const idx of [schema.primaryKey, ...schema.indexes]) {
    if (idx.name && sealed.has(idx.name)) continue;
    const paths = idx.keyPath === null ? [] : Array.isArray(idx.keyPath) ? idx.keyPath : [idx.keyPath];
    for (const p of paths) clear.add(p.split('.')[0]!);
  }
  const pk = schema.primaryKey.keyPath;
  return {
    table: schema.name,
    clear,
    binary: new Set(BINARY_FIELDS[schema.name] ?? []),
    aad: (row) => `${schema.name}|${JSON.stringify(keyOf(row, pk))}`,
  };
}

export function sealRow(row: Row, codec: Codec, key: Uint8Array): Row {
  const kept: Row = {};
  const secret: Row = {};
  for (const [k, v] of Object.entries(row)) {
    if (v === undefined) continue;
    if (isBinary(v)) {
      if (!codec.binary.has(k)) throw new Error(`encryption: unexpected binary field ${codec.table}.${k}`);
      kept[k] = v;
    } else if (codec.clear.has(k)) kept[k] = v;
    else secret[k] = v;
  }
  return { ...kept, [SEALED]: sealJson(secret, key, codec.aad(row)) };
}

export function openRow(row: unknown, codec: Codec): unknown {
  if (!row || typeof row !== 'object' || !(SEALED in row)) return row;
  const keys = vaultKeys();
  if (!keys) throw new LockedError();
  const { [SEALED]: sealed, ...kept } = row as Row;
  return { ...kept, ...openJson<Row>(sealed as Uint8Array, keys.record, codec.aad(kept)) };
}

const isSealedRow = (row: unknown): boolean => !!row && typeof row === 'object' && SEALED in row;

/**
 * A cursor whose `value` is opened. Every member is delegated explicitly: a real IDBCursor's getters throw "Illegal
 * invocation" when reached through a prototype chain (`Object.create`), which fake-indexeddb in the unit tests does
 * not show (e2e caught it).
 */
function wrapCursor(c: DBCoreCursor, codec: Codec): DBCoreCursor {
  const w: DBCoreCursor = {
    get trans() {
      return c.trans;
    },
    get key() {
      return c.key;
    },
    get primaryKey() {
      return c.primaryKey;
    },
    get value() {
      return openRow(c.value, codec);
    },
    get done() {
      return c.done;
    },
    continue: (key) => c.continue(key),
    continuePrimaryKey: (key, primaryKey) => c.continuePrimaryKey(key, primaryKey),
    advance: (count) => c.advance(count),
    start: (onNext) => c.start(onNext),
    stop: (value) => c.stop(value),
    next: () => c.next().then(() => w),
    fail: (error) => c.fail(error),
  };
  return w;
}

function encryptedTable(table: DBCoreTable): DBCoreTable {
  const codec = codecOf(table.schema);
  const open = (row: unknown) => openRow(row, codec);
  const skip = (row: unknown) => table.name === 'kv' && PLAIN_KV.has(String((row as Row | undefined)?.['key'] ?? ''));
  return {
    ...table,
    mutate(req) {
      const keys = vaultKeys();
      if ((req.type !== 'add' && req.type !== 'put') || !keys || !isSealing()) return table.mutate(req);
      const values = req.values.map((v: unknown) =>
        skip(v) || isSealedRow(v) ? v : sealRow(v as Row, codec, keys.record),
      );
      return table.mutate({ ...req, values });
    },
    get: (req) => table.get(req).then(open),
    getMany: (req) => table.getMany(req).then((rows) => rows.map(open)),
    query: (req) => table.query(req).then((res) => (req.values ? { ...res, result: res.result.map(open) } : res)),
    openCursor: (req) =>
      table.openCursor(req).then((cursor) => (cursor && req.values !== false ? wrapCursor(cursor, codec) : cursor)),
  };
}

export const encryptionMiddleware: Middleware<DBCore> = {
  stack: 'dbcore',
  name: 'emidnote-encryption',
  create: (down) => ({ ...down, table: (name) => encryptedTable(down.table(name)) }),
};
