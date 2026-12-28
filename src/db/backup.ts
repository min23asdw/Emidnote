import { z } from 'zod';
import { base64ToBytes, bytesToBase64 } from '@/lib/base64';
import { plainBlob, storeBlob } from './blobCrypto';
import { yieldToUi } from '@/lib/yieldToUi';
import { VAULT_KEY } from './encryption';
import { SEALED } from './encryptionMiddleware';
import { sha256Hex } from '@/lib/hash';
import { decryptBytes, encryptBytes, isEncrypted, isReadableHeader, PassphraseError } from './crypto';
import { DB_VERSION, SCHEMA_V3, type EmidDB } from './dexie';
import { reconcileLedger } from './repository';

/**
 * Backup / restore (spec §9.5): every table as JSON, PDFs included (base64), optionally encrypted with a
 * passphrase. Restore validates with zod, shows a diff and merges by primary key; transactions are the ledger's
 * output, so a merge re-runs the ledger instead of copying them (rows are matched by dedupeKey for the diff).
 */

const BACKUP_FORMAT = 'emidnote-backup';
export const TABLES = Object.keys(SCHEMA_V3) as (keyof typeof SCHEMA_V3)[];
export type TableName = (typeof TABLES)[number];
type Row = Record<string, unknown>;

export interface Backup {
  format: typeof BACKUP_FORMAT;
  schemaVersion: number;
  exportedAt: string;
  tables: Partial<Record<TableName, Row[]>>;
  /** Rows left out because they lack the key IndexedDB needs (one such row used to abort the whole restore). */
  skipped?: number;
}

// ---------- canonical form: stable key order, Blobs as markers ----------

interface BlobMarker {
  $blob: string;
  type: string;
}

const isBlobMarker = (v: unknown): v is BlobMarker =>
  typeof v === 'object' && v !== null && typeof (v as BlobMarker).$blob === 'string' && Object.keys(v).length === 2;

/** Deep-copy `value`, replacing each Blob by `onBlob(blob)` (async), so the result is plain JSON. */
async function mapBlobs(value: unknown, onBlob: (b: Blob) => Promise<unknown>): Promise<unknown> {
  if (value instanceof Blob) return onBlob(value);
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (const v of value) out.push(await mapBlobs(v, onBlob));
    return out;
  }
  if (value && typeof value === 'object') {
    const out: Row = {};
    for (const [k, v] of Object.entries(value)) out[k] = await mapBlobs(v, onBlob);
    return out;
  }
  return value;
}

function reviveBlobs(value: unknown): unknown {
  // A backup only ever holds PDFs; the type is forced so a planted marker cannot pose as a sealed blob.
  if (isBlobMarker(value)) return new Blob([base64ToBytes(value.$blob)], { type: 'application/pdf' });
  if (Array.isArray(value)) return value.map(reviveBlobs);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, reviveBlobs(v)]));
  }
  return value;
}

/** JSON with object keys sorted, so equal data always gives equal text. */
function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

const keyOf = (db: EmidDB, table: TableName, row: Row): string => {
  const pk = db.table(table).schema.primKey;
  const path = pk.keyPath;
  const key = Array.isArray(path) ? path.map((p) => row[p]) : row[path as string];
  return JSON.stringify(key);
};

// ---------- export ----------

export async function exportBackup(db: EmidDB, now = new Date()): Promise<Backup> {
  const tables: Partial<Record<TableName, Row[]>> = {};
  for (const name of TABLES) {
    const rows = (await db.table(name).toArray()) as Row[];
    const out: Row[] = [];
    for (const row of rows) {
      // M8: the encryption record belongs to this device; a backup carries plain data (it has its own passphrase).
      if (name === 'kv' && row.key === VAULT_KEY) continue;
      out.push(
        (await mapBlobs(row, async (stored) => {
          await yieldToUi(); // base64 of a PDF is the slow part; let the UI breathe between files
          const b = await plainBlob(stored);
          return { $blob: bytesToBase64(new Uint8Array(await b.arrayBuffer())), type: b.type } satisfies BlobMarker;
        })) as Row,
      );
    }
    tables[name] = out;
  }
  return { format: BACKUP_FORMAT, schemaVersion: DB_VERSION, exportedAt: now.toISOString(), tables };
}

/** The backup file: plain JSON, or `.emidnote` (AES-GCM) when a passphrase is given. */
export async function backupFile(backup: Backup, passphrase?: string): Promise<Uint8Array<ArrayBuffer>> {
  const json = new TextEncoder().encode(JSON.stringify(backup));
  return passphrase ? encryptBytes(json, passphrase) : json;
}

// ---------- validation (zod) ----------

const dec = z.string().regex(/^-?\d+(\.\d+)?$/, 'decimal string');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');
const money = z.object({ ccy: dec, thb: dec.nullable() });
const blob = z.object({ $blob: z.string(), type: z.string() });
const issue = z.looseObject({ rule: z.string(), level: z.enum(['WARN', 'ERROR']), message: z.string() });

const txSchema = z.looseObject({
  id: z.string().min(1),
  dedupeKey: z.string().min(1),
  tradeKey: z.string(),
  documentId: z.string().min(1),
  orderId: z.string(),
  market: z.enum(['OFFSHORE', 'TH']),
  instrument: z.enum(['STOCK', 'OPTION', 'FUND']),
  tradeDate: isoDate,
  settlementDate: z.string(),
  type: z.enum(['BUY', 'SEL', 'REW', 'EXC', 'EXP', 'DIV', 'WHT', 'SPLIT', 'ADJ']),
  symbol: z.string(),
  units: dec,
  unitPrice: dec,
  effectivePrice: dec,
  currency: z.string(),
  gross: money,
  feeInclVat: money,
  withholdingTax: money,
  total: money,
  rowWarnings: z.array(z.string()),
});

const docSchema = z.looseObject({
  id: z.string().min(1),
  fileName: z.string(),
  fileSize: z.number(),
  bytes: blob.optional(),
  docKey: z.string(),
  importedAt: z.string(),
  importBatchId: z.string(),
  docType: z.string(),
  parseStatus: z.enum(['pending', 'parsed', 'needs_review', 'failed', 'unsupported']),
  validation: z.object({ issues: z.array(issue) }),
  status: z.enum(['OK', 'WARN', 'ERROR', 'DUPLICATE']),
  parsedRows: z.array(txSchema).optional(),
});

const cancellationSchema = z.looseObject({
  id: z.string().min(1),
  emailDate: z.string(),
  kind: z.enum(['CANCEL_DUPLICATE', 'REISSUED', 'UNKNOWN']),
  status: z.enum(['RESOLVED', 'UNRESOLVED']),
});

const auditSchema = z.looseObject({
  id: z.string().min(1),
  at: z.string(),
  action: z.string(),
  documentIds: z.array(z.string()),
});

const anyRow = z.record(z.string(), z.unknown());

/**
 * Tables without a typed schema here (most are checked when the Tax page reads them): a row is kept only if it has
 * the primary key Dexie needs, so one bad row can't make bulkPut throw and abort the restore (audit).
 */
const KEYS: Partial<Record<TableName, [string, 'string' | 'number'][]>> = {
  holdingsSnapshots: [
    ['month', 'string'],
    ['symbol', 'string'],
  ],
  dividends: [['id', 'string']],
  thaiDividends: [['id', 'string']],
  cash: [['id', 'string']],
  fx: [
    ['pair', 'string'],
    ['date', 'string'],
    ['kind', 'string'],
  ],
  lots: [['id', 'string']],
  taxYears: [['year', 'number']],
};
const hasKey = (name: TableName, row: Row): boolean =>
  (KEYS[name] ?? []).every(([k, type]) => typeof row[k] === type && (type === 'number' || row[k] !== ''));
const keyedRows = z.array(z.unknown()).transform((rows) => rows.filter((r) => anyRow.safeParse(r).success) as Row[]);

const backupSchema = z.object({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.number().int().min(1).max(DB_VERSION),
  exportedAt: z.string(),
  tables: z.object({
    documents: z.array(docSchema).default([]),
    cancellations: z.array(cancellationSchema).default([]),
    transactions: z.array(txSchema).default([]),
    audit: z.array(auditSchema).default([]),
    kv: z.array(z.looseObject({ key: z.string() })).default([]),
    holdingsSnapshots: keyedRows.default([]),
    dividends: keyedRows.default([]),
    thaiDividends: keyedRows.default([]),
    cash: keyedRows.default([]),
    fx: keyedRows.default([]),
    lots: keyedRows.default([]),
    taxYears: keyedRows.default([]),
  }),
});

/** Rows by primary key, the last one winning (bulkAdd would throw on a repeated key). Order of first sight is kept. */
function primaryKey(table: TableName, row: Row): string {
  const first = SCHEMA_V3[table].split(',')[0]!.trim();
  const fields = first.replace(/^\[|\]$/g, '').split('+');
  return JSON.stringify(fields.map((f) => row[f]));
}

function dedupeByKey(rows: Row[], key: (r: Row) => string): Row[] {
  return [...new Map(rows.map((r) => [key(r), r] as const)).values()];
}

export class BackupFormatError extends Error {
  constructor(readonly issues: string[]) {
    super(`not a valid EmidNote backup: ${issues.slice(0, 3).join('; ')}`);
    this.name = 'BackupFormatError';
  }
}

/**
 * Read a backup file (JSON or `.emidnote`). Throws PassphraseError when a passphrase is needed or wrong, and
 * BackupFormatError when the content is not a backup this version can restore.
 */
export async function readBackupFile(data: Uint8Array, passphrase?: string): Promise<Backup> {
  let bytes = data;
  if (isEncrypted(data)) {
    // Refuse a bad header before asking for the passphrase, not after the person has typed it.
    if (!isReadableHeader(data)) throw new BackupFormatError(['unsupported encryption header']);
    if (!passphrase) throw new PassphraseError('NEED');
    bytes = await decryptBytes(data, passphrase);
  }
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new BackupFormatError(['not JSON']);
  }
  const parsed = backupSchema.safeParse(json);
  if (!parsed.success) {
    throw new BackupFormatError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  }
  const raw = (json as { tables?: Record<string, unknown[]> }).tables ?? {};
  const tables = parsed.data.tables as Record<TableName, Row[]>;
  let skipped = 0;
  const kept = Object.fromEntries(
    TABLES.map((t) => {
      const rows = (tables[t] ?? []).filter((r) => hasKey(t, r));
      if (KEYS[t]) skipped += (Array.isArray(raw[t]) ? raw[t].length : 0) - rows.length;
      // Backups are exported decrypted, so a sealed envelope here is planted: stored as is it would break reads.
      if (rows.some((r) => SEALED in r)) throw new BackupFormatError([`${t}: a row carries an encryption envelope`]);
      try {
        const unique = dedupeByKey(
          rows.map((r) => reviveBlobs(r) as Row),
          (r) => primaryKey(t, r),
        );
        // `transactions` also has a unique dedupeKey index, which bulkAdd would trip over as well.
        return [t, t === 'transactions' ? dedupeByKey(unique, (r) => String(r.dedupeKey)) : unique];
      } catch {
        // A `$blob` marker holding non-base64 text passes the schema; report a bad file instead of a raw atob error.
        throw new BackupFormatError([`${t}: a stored PDF is not valid base64`]);
      }
    }),
  );
  return {
    format: BACKUP_FORMAT,
    schemaVersion: parsed.data.schemaVersion,
    exportedAt: parsed.data.exportedAt,
    tables: kept,
    ...(skipped > 0 ? { skipped } : {}),
  };
}

// ---------- diff + restore ----------

export interface TableDiff {
  added: number;
  same: number;
  conflict: number;
}
export interface RestorePlan {
  /** The database is empty: the backup is restored verbatim (wipe → restore gives identical data). */
  emptyTarget: boolean;
  tables: Record<TableName, TableDiff>;
}

/** Comparable text of a row; Blobs compare by size and type (document ids are already the PDF's SHA-256). */
function rowText(row: Row): string {
  return canonicalJson(stripBlobs(row));
}
function stripBlobs(value: unknown): unknown {
  // Sealed and plain copies of one PDF differ in size and type; the document id is the PDF's SHA-256 anyway.
  if (value instanceof Blob) return { $blob: true };
  if (Array.isArray(value)) return value.map(stripBlobs);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, stripBlobs(v)]));
  }
  return value;
}

export async function planRestore(db: EmidDB, backup: Backup): Promise<RestorePlan> {
  const tables = {} as Record<TableName, TableDiff>;
  let emptyTarget = true;
  for (const name of TABLES) {
    const current = (await db.table(name).toArray()) as Row[];
    if (current.length > 0) emptyTarget = false;
    // Transactions are compared by dedupeKey (spec §9.5), every other table by primary key.
    const key = name === 'transactions' ? (r: Row) => String(r.dedupeKey) : (r: Row) => keyOf(db, name, r);
    const have = new Map(current.map((r) => [key(r), rowText(r)]));
    const diff: TableDiff = { added: 0, same: 0, conflict: 0 };
    for (const row of backup.tables[name] ?? []) {
      const mine = have.get(key(row));
      if (mine === undefined) diff.added++;
      else if (mine === rowText(row)) diff.same++;
      else diff.conflict++;
    }
    tables[name] = diff;
  }
  return { emptyTarget, tables };
}

export type ConflictPolicy = 'keep' | 'replace';

/**
 * Restore a backup. Into an empty database every table is written verbatim. Into a database with data, rows are
 * merged by primary key (conflicts follow `policy`) and the transaction table is rebuilt by the ledger.
 */
export async function restoreBackup(db: EmidDB, backup: Backup, policy: ConflictPolicy = 'keep'): Promise<RestorePlan> {
  const plan = await planRestore(db, backup);
  const names = plan.emptyTarget ? TABLES : TABLES.filter((t) => t !== 'transactions');
  // M8: PDFs are sealed before the transaction when encryption is on (WebCrypto must not run inside it), and a
  // backup's own vault record, if any, is never restored over this device's.
  const tablesIn: Partial<Record<TableName, Row[]>> = {};
  for (const name of names) {
    const rows = (backup.tables[name] ?? []).filter((r) => !(name === 'kv' && r.key === VAULT_KEY));
    tablesIn[name] = (await mapBlobs(rows, storeBlob)) as Row[];
  }
  await db.transaction(
    'rw',
    names.map((n) => db.table(n)),
    async () => {
      for (const name of names) {
        const rows = tablesIn[name] ?? [];
        if (rows.length === 0) continue;
        const table = db.table(name);
        if (plan.emptyTarget) {
          await table.bulkAdd(rows);
          continue;
        }
        const existing = new Map(((await table.toArray()) as Row[]).map((r) => [keyOf(db, name, r), r]));
        const write = rows.filter((r) => {
          const mine = existing.get(keyOf(db, name, r));
          return mine === undefined || (policy === 'replace' && rowText(mine) !== rowText(r));
        });
        await table.bulkPut(write);
      }
    },
  );
  if (!plan.emptyTarget) await reconcileLedger(db);
  return plan;
}

// ---------- fingerprint ----------

/**
 * SHA-256 over every table in canonical form (rows sorted by primary key, PDFs by their own SHA-256). Equal data
 * gives an equal fingerprint, which is how backup → wipe → restore is verified (spec §13 M3).
 */
export async function hashDatabase(db: EmidDB): Promise<string> {
  const parts: string[] = [];
  for (const name of [...TABLES].sort()) {
    const rows = ((await db.table(name).toArray()) as Row[]).filter((r) => !(name === 'kv' && r.key === VAULT_KEY));
    const plain = await Promise.all(
      rows.map(
        async (r) =>
          [
            keyOf(db, name, r),
            canonicalJson(
              await mapBlobs(r, async (stored) => {
                const b = await plainBlob(stored); // the same PDF hashes the same, sealed or not
                return { $blob: await sha256Hex(new Uint8Array(await b.arrayBuffer())), type: b.type };
              }),
            ),
          ] as const,
      ),
    );
    plain.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    parts.push(
      `${name}:${plain.length}:${await sha256Hex(new TextEncoder().encode(plain.map((p) => p[1]).join('\n')))}`,
    );
  }
  return sha256Hex(new TextEncoder().encode(parts.join('\n')));
}
