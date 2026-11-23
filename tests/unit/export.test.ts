import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { openDb, type EmidDB } from '@/db/dexie';
import { reconcileLedger, saveCancellations, saveDocument, toSourceDocument } from '@/db/repository';
import {
  backupFile,
  BackupFormatError,
  exportBackup,
  hashDatabase,
  planRestore,
  readBackupFile,
  restoreBackup,
} from '@/db/backup';
import {
  decryptBytes,
  encryptBytes,
  isEncrypted,
  isReadableHeader,
  MAX_READ_ITERATIONS,
  MIN_BACKUP_PASSPHRASE,
  PassphraseError,
  PBKDF2_ITERATIONS,
} from '@/db/crypto';
import { parseDocument } from '@/parsers';
import { voidDocument } from '@/review/actions';
import { buildTxRows } from '@/export/txRows';
import { buildDocRows } from '@/export/docRows';
import { toCsv, BOM } from '@/export/csv';
import { buildWorkbook } from '@/export/excel';
import { runLedger } from '@/domain/lots';
import { EXPORT_COLUMNS, EXPORT_EXTRA } from '@/export/columns';
import type { InvoiceCancellation, SourceDocument } from '@/domain/types';
import { dupCopy, dupOriginal, single, brokenTotal } from '../fixtures/cases';
import type { NoteSpec } from '../fixtures/dimeFixture';
import { pagesOf } from './helpers';

let db: EmidDB;
let n = 0;
beforeEach(() => {
  db = openDb(`export-${n++}`);
});
afterEach(async () => {
  await db.delete();
});

const pdfBytes = (seed: string) =>
  new Blob([new TextEncoder().encode(`%PDF-1.7 fake ${seed}`)], { type: 'application/pdf' });

async function store(spec: NoteSpec, id: string, target = db) {
  const outcome = parseDocument(await pagesOf(spec));
  await saveDocument(
    target,
    toSourceDocument(id, true, outcome, {
      fileName: `Dime_offshore_confirmationNote_${spec.taxInvoiceNo}.pdf`,
      fileSize: 10,
      bytes: pdfBytes(id),
      importBatchId: 'b1',
      importedAt: `2026-10-04T00:00:0${n % 10}.000Z`,
    }),
  );
}

async function seed(target = db) {
  await store(single, 'a'.repeat(64), target);
  await store(dupOriginal, 'b'.repeat(64), target);
  await store(dupCopy, 'c'.repeat(64), target);
  await store(brokenTotal, 'd'.repeat(64), target);
  const notice: InvoiceCancellation = {
    id: 'n1',
    emailDate: '2026-01-02T03:00:00.000Z',
    kind: 'CANCEL_DUPLICATE',
    cancelledInvoiceNo: dupCopy.taxInvoiceNo,
    status: 'UNRESOLVED',
  };
  await saveCancellations(target, [notice]);
  await reconcileLedger(target);
}

async function rows(target = db) {
  const docs = await target.documents.toArray();
  return { rows: buildTxRows(await target.transactions.toArray(), new Map(docs.map((d) => [d.id, d]))), docs };
}

describe('transaction rows (spec §8)', () => {
  it('flattens every field with file name and validation state, newest first', async () => {
    await seed();
    const { rows: r } = await rows();
    expect(r).toHaveLength(single.rows.length + dupOriginal.rows.length + dupCopy.rows.length + brokenTotal.rows.length);
    expect(r.every((x) => x.fileName.endsWith('.pdf'))).toBe(true);
    expect([...r].map((x) => x.tradeDate)).toEqual(
      [...r]
        .map((x) => x.tradeDate)
        .sort()
        .reverse(),
    );
    // the cancelled duplicate's rows are present but excluded
    const voided = r.filter((x) => x.excludedReason === 'VOIDED');
    expect(voided.length).toBe(dupCopy.rows.length);
    // brokenTotal has a V2 ERROR on one row
    expect(r.some((x) => x.taxInvoiceNo === brokenTotal.taxInvoiceNo && x.check === 'ERROR')).toBe(true);
    expect(r.find((x) => x.taxInvoiceNo === single.taxInvoiceNo)?.check).toBe('OK');
  });
});

describe('CSV (spec §8)', () => {
  it('starts with a BOM, quotes, keeps exact decimals and guards formula-like text', async () => {
    await seed();
    const { rows: r } = await rows();
    const tricky = { ...r[0]!, symbol: '=HYPERLINK("x")', fileName: 'a,"b".pdf' };
    const csv = toCsv([tricky, ...r.slice(1)], (k) => (k === 'symbol' ? 'หลักทรัพย์' : k));
    expect(csv.startsWith(BOM)).toBe(true);
    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]!.split(',')).toHaveLength(EXPORT_COLUMNS.length + EXPORT_EXTRA.length);
    expect(lines[0]).toContain('หลักทรัพย์');
    expect(lines[1]).toContain(`"'=HYPERLINK(""x"")"`);
    expect(lines[1]).toContain('"a,""b"".pdf"');
    expect(lines[1]).toContain(r[0]!.units); // 7-place decimal string, untouched
    expect(lines).toHaveLength(r.length + 2); // header + rows + trailing CRLF
  });
});

describe('Excel workbook (spec §7.7)', () => {
  it('has styled sheets with real numbers and dates, frozen header, autofilter and a Raw copy', async () => {
    await seed();
    const { rows: r, docs } = await rows();
    const buf = await buildWorkbook({
      rows: r,
      docs: buildDocRows(docs),
      labels: { tradeDate: 'วันที่' },
      readme: [['units', 'จำนวนหน่วย']],
      exportedAt: '2026-10-04T00:00:00.000Z',
    });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Transactions', 'Documents', 'Raw', 'README']);

    const ws = wb.getWorksheet('Transactions')!;
    expect(ws.rowCount).toBe(r.length + 1);
    expect(ws.getCell('A1').value).toBe('วันที่');
    expect(ws.getRow(1).font?.bold).toBe(true);
    expect(ws.getCell('A1').fill).toMatchObject({ type: 'pattern', pattern: 'solid' });
    expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
    expect(ws.autoFilter).toBe('A1:AB1'); // header row, every column

    const col = (key: string) => EXPORT_COLUMNS.findIndex((c) => c.key === key) + 1;
    const first = ws.getRow(2);
    expect(first.getCell(col('tradeDate')).value).toBeInstanceOf(Date);
    expect(first.getCell(col('tradeDate')).numFmt).toBe('dd/mm/yyyy');
    expect(typeof first.getCell(col('units')).value).toBe('number');
    expect(first.getCell(col('units')).numFmt).toBe('0.0000000');
    expect(first.getCell(col('totalThb')).numFmt).toBe('#,##0.00');

    const struck = ws.getSheetValues().findIndex((v, i) => i > 1 && Array.isArray(v) && v.includes('VOIDED'));
    expect(ws.getRow(struck).font?.strike).toBe(true);

    const raw = wb.getWorksheet('Raw')!;
    expect(raw.getRow(2).getCell(2).value).toBe(r[0]!.units); // exact string
    expect(wb.getWorksheet('Documents')!.rowCount).toBe(docs.length + 1);
  });

  it('adds Positions, Lots, Realized and Checks from the FIFO engine when given the transactions', async () => {
    await seed();
    const { rows: r, docs } = await rows();
    const transactions = await db.transactions.toArray();
    const sale = {
      ...transactions.find((t) => t.type === 'BUY')!,
      id: 'sale',
      dedupeKey: 'x|sale',
      type: 'SEL' as const,
      tradeDate: '2026-12-31',
    };
    const ledger = runLedger({ transactions: [...transactions, sale], method: 'FIFO' });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(
      await buildWorkbook({
        rows: r,
        docs: buildDocRows(docs),
        labels: { 'pos.symbol': 'หลักทรัพย์', 'check.OVERSELL': 'ขายเกิน' },
        readme: [],
        exportedAt: '2026-10-04T00:00:00.000Z',
        transactions: [...transactions, sale],
      }),
    );
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      'Transactions',
      'Documents',
      'Positions',
      'Lots',
      'Realized',
      'Checks',
      'Raw',
      'README',
    ]);
    const pos = wb.getWorksheet('Positions')!;
    expect(pos.rowCount).toBe(ledger.positions.length + 1);
    expect(pos.getCell('B1').value).toBe('หลักทรัพย์');
    expect(pos.getRow(1).font?.bold).toBe(true);
    expect(pos.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
    expect(wb.getWorksheet('Lots')!.rowCount).toBe(ledger.lots.length + 1);
    const realized = wb.getWorksheet('Realized')!;
    expect(realized.rowCount).toBe(ledger.matches.length + 1);
    expect(realized.getCell('A2').value).toBeInstanceOf(Date);
    expect(typeof realized.getCell('H2').value).toBe('number'); // gainCcy
    expect(wb.getWorksheet('Checks')!.rowCount).toBe(ledger.warnings.length + 1);
  });
});

describe('encryption (spec §9.3/§9.5)', () => {
  it('round-trips and rejects a wrong passphrase', async () => {
    const plain = new TextEncoder().encode('{"hello":"ไทย"}');
    const enc = await encryptBytes(plain, 'correct horse', 1000);
    expect(isEncrypted(enc)).toBe(true);
    expect(new TextDecoder().decode(await decryptBytes(enc, 'correct horse'))).toBe('{"hello":"ไทย"}');
    await expect(decryptBytes(enc, 'wrong')).rejects.toBeInstanceOf(PassphraseError);
  });
  it('writes 600,000 iterations and refuses a passphrase under 8 characters', async () => {
    const plain = new TextEncoder().encode('{}');
    await expect(encryptBytes(plain, 'abcdefg', 1000)).rejects.toThrow('too short');
    expect(PBKDF2_ITERATIONS).toBe(600_000);
    expect(MIN_BACKUP_PASSPHRASE).toBe(8);
  });
  it('refuses a file asking for too many iterations before the passphrase is typed, keeps old files readable', async () => {
    const enc = await encryptBytes(new TextEncoder().encode('{}'), 'abcd1234', 1000);
    const withIterations = (n: number) => {
      const copy = enc.slice();
      new DataView(copy.buffer).setUint32(9, n); // "EMIDNOTE" | version | iterations
      return copy;
    };
    expect(isReadableHeader(withIterations(310_000))).toBe(true); // backups made before 600,000
    expect(isReadableHeader(withIterations(MAX_READ_ITERATIONS))).toBe(true);
    expect(isReadableHeader(withIterations(MAX_READ_ITERATIONS + 1))).toBe(false);
    expect(isReadableHeader(withIterations(0))).toBe(false);
    await expect(readBackupFile(withIterations(0xffffffff))).rejects.toBeInstanceOf(BackupFormatError);
    await expect(decryptBytes(withIterations(0xffffffff), 'abcd1234')).rejects.toThrow('not an EmidNote');
  });
});

describe('backup → wipe → restore (spec §9.5, §13 M3)', () => {
  it('gives identical data (same fingerprint), PDFs and decisions included', async () => {
    await seed();
    await voidDocument(db, 'c'.repeat(64), 'b'.repeat(64)); // an audit entry and a manual void
    const before = await hashDatabase(db);
    const file = await backupFile(await exportBackup(db));

    const name = db.name;
    await db.delete();
    db = openDb(name);
    expect(await db.documents.count()).toBe(0);

    const backup = await readBackupFile(file);
    const plan = await restoreBackup(db, backup);
    expect(plan.emptyTarget).toBe(true);
    expect(await hashDatabase(db)).toBe(before);
    const doc = (await db.documents.get('a'.repeat(64)))!;
    expect(doc.bytes).toBeInstanceOf(Blob);
    expect(await doc.bytes!.text()).toBe(`%PDF-1.7 fake ${'a'.repeat(64)}`);
  });

  it('encrypted backups need the passphrase', async () => {
    await seed();
    const before = await hashDatabase(db);
    const file = await backupFile(await exportBackup(db), 'pass phrase');
    expect(isEncrypted(file)).toBe(true);
    await expect(readBackupFile(file)).rejects.toMatchObject({ reason: 'NEED' });
    await expect(readBackupFile(file, 'nope')).rejects.toMatchObject({ reason: 'INCORRECT' });
    const name = db.name;
    await db.delete();
    db = openDb(name);
    await restoreBackup(db, await readBackupFile(file, 'pass phrase'));
    expect(await hashDatabase(db)).toBe(before);
  });

  it('a tax row without its key is skipped and counted instead of aborting the restore (M6 audit)', async () => {
    await seed();
    await db.cash.put({
      id: 'm1',
      date: '2025-01-02',
      kind: 'THB_TO_USD',
      amountUSD: '1',
      isRemittanceToThailand: false,
      source: 'MANUAL',
    });
    const json = JSON.parse(new TextDecoder().decode(await backupFile(await exportBackup(db))));
    json.tables.cash.push({ date: '2025-01-03', kind: 'THB_TO_USD' }); // no id
    json.tables.taxYears.push({ otherIncome: [] }); // no year
    const backup = await readBackupFile(new TextEncoder().encode(JSON.stringify(json)));
    expect(backup.skipped).toBe(2);
    const name = db.name;
    await db.delete();
    db = openDb(name);
    await restoreBackup(db, backup);
    expect((await db.cash.toArray()).map((c) => c.id)).toEqual(['m1']);
  });

  it('the fingerprint changes when data changes', async () => {
    await seed();
    const a = await hashDatabase(db);
    await voidDocument(db, 'c'.repeat(64), 'b'.repeat(64));
    expect(await hashDatabase(db)).not.toBe(a);
  });

  it('merging into existing data shows added/same/conflict and rebuilds the ledger', async () => {
    await seed();
    const backup = await readBackupFile(await backupFile(await exportBackup(db)));

    const name = db.name;
    await db.delete();
    db = openDb(name);
    await store(single, 'a'.repeat(64)); // same file, already here
    await reconcileLedger(db);
    // change it locally so it conflicts with the backup
    const local = (await db.documents.get('a'.repeat(64)))!;
    await db.documents.put({ ...local, fileName: 'renamed.pdf' } satisfies SourceDocument);

    const plan = await planRestore(db, backup);
    expect(plan.emptyTarget).toBe(false);
    expect(plan.tables.documents).toEqual({ added: 3, same: 0, conflict: 1 });
    expect(plan.tables.transactions.same).toBe(single.rows.length);

    await restoreBackup(db, backup, 'keep');
    expect((await db.documents.get('a'.repeat(64)))!.fileName).toBe('renamed.pdf');
    expect(await db.documents.count()).toBe(4);
    // the ledger ran: the cancelled duplicate is voided again, rows have unique dedupe keys
    const tx = await db.transactions.toArray();
    expect(tx.filter((t) => t.excludedReason === 'VOIDED')).toHaveLength(dupCopy.rows.length);

    await restoreBackup(db, backup, 'replace');
    expect((await db.documents.get('a'.repeat(64)))!.fileName).toContain(single.taxInvoiceNo);
  });

  it('rejects files that are not backups, with the reason', async () => {
    await expect(readBackupFile(new TextEncoder().encode('hello'))).rejects.toBeInstanceOf(BackupFormatError);
    const bad = { format: 'emidnote-backup', schemaVersion: 2, exportedAt: 'x', tables: { transactions: [{ id: 1 }] } };
    await expect(readBackupFile(new TextEncoder().encode(JSON.stringify(bad)))).rejects.toThrow(/transactions\.0/);
    const future = { format: 'emidnote-backup', schemaVersion: 99, exportedAt: 'x', tables: {} };
    await expect(readBackupFile(new TextEncoder().encode(JSON.stringify(future)))).rejects.toThrow(/schemaVersion/);
  });
});
