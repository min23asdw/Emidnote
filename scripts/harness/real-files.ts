/**
 * Real-file harness (spec §12, §13 M1). Runs the production parser, validator and ledger over the owner's real
 * Dime export on this machine. The code holds no data: inputs come from gitignored folders, the password from
 * env DIME_PDF_PASSWORD (or .env.local), and the detailed report goes to gitignored local-fixtures/out/.
 *
 *   npm run harness                         # docs/raw_mbox/Dime.mbox (PDFs + cancellation e-mails)
 *   npm run harness -- --pdf-dir docs/raw_pdf --mbox docs/raw_mbox/Dime.mbox
 *
 * Exit code 0 only when the M1 acceptance numbers hold.
 */
// Must load before Dexie: M2 checks run the app's real persistence path on an in-memory IndexedDB.
import 'fake-indexeddb/auto';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { MboxSplitter } from '@/email/mbox';
import { readDimeEmail, type EmailPdf } from '@/email/dimeEmail';
import { extractPages, type PdfjsLike } from '@/pdf/extract';
import { parseDocument, type ParseResult } from '@/parsers';
import { reconcile, type LedgerDoc } from '@/import/reconcile';
import { sha256Hex } from '@/lib/hash';
import type { InvoiceCancellation, ValidationIssue } from '@/domain/types';
import Decimal from 'decimal.js';
import ExcelJS from 'exceljs';
import { openDb, type EmidDB } from '@/db/dexie';
import { backupFile, exportBackup, hashDatabase, readBackupFile, restoreBackup } from '@/db/backup';
import { buildTxRows } from '@/export/txRows';
import { buildDocRows } from '@/export/docRows';
import { buildWorkbook } from '@/export/excel';
import { EXPORT_COLUMNS } from '@/export/columns';
import { toCsv } from '@/export/csv';
import { runLedger } from '@/domain/lots';
import { buildDashboard, SANKEY_IN } from '@/features/dashboard/model';
import { tickersOf } from '@/features/colors/colorStore';
import { assignColors, EMPTY_STORE } from '@/features/colors/tickerColors';
import type { Transaction } from '@/domain/types';
import { reconcileLedger, saveCancellations, saveDocument, toSourceDocument } from '@/db/repository';
import { buildReviewItems, countBySeverity, type ReviewItem } from '@/review/items';
import { voidDocument } from '@/review/actions';

const TARGET = { offshoreRows: 1863, regeneratedRows: 6, voidedRows: 9, counted: 1848 };
const ROOT = path.resolve(import.meta.dirname, '../..');
const OUT_DIR = path.join(ROOT, 'local-fixtures/out');

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function loadPassword(): string {
  if (process.env.DIME_PDF_PASSWORD) return process.env.DIME_PDF_PASSWORD;
  const envFile = path.join(ROOT, '.env.local');
  if (fs.existsSync(envFile)) {
    const line = fs
      .readFileSync(envFile, 'utf8')
      .split(/\r?\n/)
      .find((l) => l.startsWith('DIME_PDF_PASSWORD='));
    const value = line
      ?.slice('DIME_PDF_PASSWORD='.length)
      .trim()
      .replace(/^["']|["']$/g, '');
    if (value) return value;
  }
  throw new Error('DIME_PDF_PASSWORD is not set (env or .env.local)');
}

async function readMbox(
  file: string,
): Promise<{ pdfs: EmailPdf[]; cancellations: InvoiceCancellation[]; emails: number; dime: number }> {
  const pending: Promise<void>[] = [];
  const pdfs: EmailPdf[] = [];
  const cancellations: InvoiceCancellation[] = [];
  let dime = 0;
  const splitter = new MboxSplitter((raw) => {
    pending.push(
      readDimeEmail(raw).then((r) => {
        if (r.kind !== 'not_dime' && r.kind !== 'unreadable') dime++;
        if (r.kind === 'pdfs') pdfs.push(...r.pdfs);
        if (r.kind === 'cancellation') cancellations.push(r.cancellation);
      }),
    );
  });
  for await (const chunk of fs.createReadStream(file, { highWaterMark: 1 << 20 })) splitter.push(chunk as Uint8Array);
  splitter.end();
  await Promise.all(pending);
  return { pdfs, cancellations, emails: splitter.stats.messages, dime };
}

function readPdfDir(dir: string): EmailPdf[] {
  return fs
    .readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith('.pdf'))
    .map((f) => ({ fileName: f, bytes: new Uint8Array(fs.readFileSync(path.join(dir, f))) }));
}

interface Parsed {
  id: string;
  fileName: string;
  emailDate?: string;
  kind: 'parsed' | 'unsupported' | 'unknown' | 'failed';
  result?: ParseResult;
  error?: string;
}

async function main(): Promise<void> {
  const t0 = performance.now();
  const password = loadPassword();
  const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfjsLike;
  const mbox = arg('mbox') ?? (arg('pdf-dir') ? undefined : 'docs/raw_mbox/Dime.mbox');
  const pdfDir = arg('pdf-dir');

  let inputs: EmailPdf[] = [];
  let cancellations: InvoiceCancellation[] = [];
  if (mbox) {
    const m = await readMbox(path.resolve(ROOT, mbox));
    console.log(
      `mbox: ${m.emails} e-mails, ${m.dime} from Dime, ${m.pdfs.length} PDF attachments, ${m.cancellations.length} cancel/update notices`,
    );
    cancellations = m.cancellations;
    if (!pdfDir) inputs = m.pdfs;
  }
  if (pdfDir) inputs = readPdfDir(path.resolve(ROOT, pdfDir));

  // File-level dedupe (spec §4.6): identical bytes are skipped before parsing.
  const seen = new Set<string>();
  const unique: (EmailPdf & { id: string })[] = [];
  let byteDuplicates = 0;
  for (const pdf of inputs) {
    const id = await sha256Hex(pdf.bytes);
    if (seen.has(id)) byteDuplicates++;
    else {
      seen.add(id);
      unique.push({ ...pdf, id });
    }
  }

  const parsed: Parsed[] = [];
  for (const pdf of unique) {
    try {
      const { pages } = await extractPages(pdfjs, pdf.bytes.slice(), { password });
      const outcome = parseDocument(pages);
      parsed.push({
        id: pdf.id,
        fileName: pdf.fileName,
        emailDate: pdf.emailDate,
        kind: outcome.kind,
        ...(outcome.kind !== 'unknown' ? { result: outcome.result } : {}),
      });
    } catch (e) {
      parsed.push({ id: pdf.id, fileName: pdf.fileName, kind: 'failed', error: e instanceof Error ? e.name : 'Error' });
    }
  }

  const importedAt = new Date().toISOString();
  const ledgerDocs: LedgerDoc[] = parsed
    .filter((p) => p.kind === 'parsed' && p.result)
    .map((p) => ({
      id: p.id,
      taxInvoiceNo: p.result!.header.taxInvoiceNo,
      emailDate: p.emailDate,
      importedAt,
      effectiveDate: p.result!.header.effectiveDate,
      issueDate: p.result!.header.issueDate,
      parsedRows: p.result!.rows,
    }));
  const ledger = reconcile(ledgerDocs, cancellations);

  // ---- report ----
  const docsByType = count(parsed.map((p) => p.result?.docType ?? p.kind));
  const allRows = parsed.flatMap((p) => p.result?.rows ?? []);
  const offshore = allRows.filter((r) => r.market === 'OFFSHORE');
  const regeneratedDocs = [...ledger.docs].filter(([, o]) => o.role === 'REGENERATED').map(([id]) => id);
  const regeneratedRows = parsed.filter((p) => regeneratedDocs.includes(p.id)).flatMap((p) => p.result?.rows ?? []);
  const counted = ledger.transactions.filter((t) => !t.excludedReason && t.market === 'OFFSHORE');
  const voided = ledger.transactions.filter((t) => t.excludedReason === 'VOIDED' && t.market === 'OFFSHORE');
  const suspected = ledger.transactions.filter((t) => t.excludedReason === 'SUSPECTED_DUPLICATE');
  const issues: (ValidationIssue & { file: string })[] = [
    ...parsed.flatMap((p) => (p.result?.issues ?? []).map((i) => ({ ...i, file: p.fileName }))),
    ...[...ledger.docs].flatMap(([id, o]) =>
      o.issues.map((i) => ({ ...i, file: parsed.find((p) => p.id === id)!.fileName })),
    ),
  ];
  const issueCounts = count(issues.map((i) => `${i.rule} ${i.level}`));
  const v1to4 = issues.filter((i) => /^V[1-4]b?$/.test(i.rule));

  console.log(
    `\nPDFs: ${inputs.length} (${byteDuplicates} byte-identical duplicates skipped) → ${unique.length} parsed`,
  );
  console.log('documents:', docsByType);
  console.log(
    'offshore rows by type:',
    count(offshore.map((r) => r.type)),
    `options: ${offshore.filter((r) => r.instrument === 'OPTION').length}`,
  );
  console.log('thai rows:', allRows.filter((r) => r.market === 'TH').length);
  console.log('MICs:', count(offshore.map((r) => r.exchangeMic ?? '(none)')));
  console.log(
    'cancellations:',
    ledger.cancellations.map((c) => `${c.kind} ${c.status}`),
  );
  console.log(
    'roles:',
    count([...ledger.docs.values()].map((o) => o.role)),
    `voided docs: ${[...ledger.docs.values()].filter((o) => o.voidedBy).length}`,
  );
  console.log('issues by rule:', issueCounts);
  if (v1to4.length)
    console.log(
      'V1–V4 issues (first 10):',
      v1to4.slice(0, 10).map((i) => `${i.rule} ${i.level} ${i.message} ${JSON.stringify(i.details ?? {})}`),
    );
  const errors = issues.filter((i) => i.level === 'ERROR');
  if (errors.length)
    console.log(
      'ERRORs (first 10):',
      errors.slice(0, 10).map((i) => `${i.rule} ${i.message}`),
    );
  const failed = parsed.filter((p) => p.kind === 'failed' || p.kind === 'unknown');
  if (failed.length)
    console.log(
      'failed/unknown:',
      failed.map((p) => `${p.kind} ${p.error ?? ''}`),
    );

  const checks: [string, boolean, string][] = [
    ['offshore rows parsed', offshore.length === TARGET.offshoreRows, `${offshore.length} / ${TARGET.offshoreRows}`],
    [
      'regenerated copy rows',
      regeneratedRows.length === TARGET.regeneratedRows,
      `${regeneratedRows.length} / ${TARGET.regeneratedRows}`,
    ],
    // With the e-mails, the notices void both invoices; PDFs alone fall back to V9 (held for Review, not counted).
    mbox
      ? [
          'rows on cancelled invoices',
          voided.length === TARGET.voidedRows && suspected.length === 0,
          `voided ${voided.length} / ${TARGET.voidedRows}, suspected ${suspected.length}`,
        ]
      : [
          'rows held as duplicate invoices',
          suspected.length === TARGET.voidedRows,
          `${suspected.length} / ${TARGET.voidedRows}`,
        ],
    ['counted offshore rows', counted.length === TARGET.counted, `${counted.length} / ${TARGET.counted}`],
    ['V1–V4 ERROR/WARN', v1to4.length === 0, `${v1to4.length}`],
    [
      'all cancellations resolved',
      mbox ? ledger.cancellations.length === 2 && ledger.cancellations.every((c) => c.status === 'RESOLVED') : true,
      `${ledger.cancellations.filter((c) => c.status === 'RESOLVED').length}/${ledger.cancellations.length}`,
    ],
    // Unknown files are not Dime trading documents (a 2026 export has a contract and Dime Gold terms): info only.
    ['no failed PDFs', failed.every((f) => f.kind !== 'failed'), `${failed.length} unknown/failed`],
    ...statementChecks(parsed),
  ];
  console.log('\nM1 acceptance');
  for (const [name, ok, detail] of checks) console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(30)} ${detail}`);
  const m2 = await reviewChecks(parsed, cancellations, !!mbox);
  checks.push(...m2);
  console.log(`\n${((performance.now() - t0) / 1000).toFixed(1)}s`);

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(OUT_DIR, 'harness-report.json'),
    JSON.stringify(
      {
        issues,
        docs: parsed.map((p) => ({ ...p, role: ledger.docs.get(p.id)?.role })),
        cancellations: ledger.cancellations,
      },
      null,
      1,
    ),
  );
  fs.writeFileSync(
    path.join(OUT_DIR, 'harness-summary.json'),
    JSON.stringify(buildSummary(parsed, issues, checks), null, 1),
  );
  process.exitCode = checks.every(([, ok]) => ok) ? 0 : 1;
}

/**
 * Details that change on every run (backup hash, size, timings) must not enter the baseline, and neither may real
 * file names (they carry order numbers).
 */
const stable = (detail: string): string =>
  detail
    .replace(/[^\s;|]+\.pdf/gi, '<file>')
    .replace(/[0-9a-f]{12}…/g, '<hash>')
    .replace(/[0-9]+ KB/g, '<size>')
    .replace(/[0-9]+ms/g, '<ms>');

const sorted = <T>(o: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));

/**
 * Privacy-safe, run-independent summary for `npm run harness:baseline` / `harness:check` (see baseline.ts):
 * counts and a hash of the THB amounts only. No amounts, names, account numbers or file names.
 */
function buildSummary(
  parsed: Parsed[],
  issues: readonly ValidationIssue[],
  checks: readonly [string, boolean, string][],
): Record<string, unknown> {
  const types = [...new Set(parsed.map((p) => p.result?.docType ?? p.kind))].sort();
  const byType: Record<string, unknown> = {};
  for (const t of types) {
    const docs = parsed.filter((p) => (p.result?.docType ?? p.kind) === t);
    const rs = docs.flatMap((p) => p.result?.rows ?? []);
    // Amounts are personal: store one hash over every row's amounts, not the sums. A hash of a 2-decimal sum alone
    // could be guessed by trying values; this one changes whenever any single amount changes.
    const amountsHash = createHash('sha256')
      .update(
        rs
          .map((r) => `${new Decimal(r.gross.thb ?? 0).toFixed(2)}|${new Decimal(r.total.thb ?? 0).toFixed(2)}`)
          .sort()
          .join('\n'),
      )
      .digest('hex')
      .slice(0, 16);
    const iss = docs.flatMap((p) => p.result?.issues ?? []);
    byType[t] = {
      documents: docs.length,
      pages: docs.reduce((a, p) => a + (p.result?.pageCount ?? 0), 0),
      rows: rs.length,
      amountsHash,
      issues: sorted(count(iss.map((i) => `${i.rule} ${i.level}`))),
      statements: docs.filter((p) => p.result?.statement).length,
      holdingsRows: docs.reduce((a, p) => a + (p.result?.statement?.holdings?.length ?? 0), 0),
      depositStatements: docs.filter((p) => p.result?.deposit).length,
    };
  }
  return {
    version: 2,
    documentsByType: byType,
    allIssuesByRule: sorted(count(issues.map((i) => `${i.rule} ${i.level}`))),
    acceptance: checks.map(([name, ok, detail]) => ({ name, ok, detail: stable(detail) })),
  };
}

/**
 * M6: every monthly statement has its summary read, and the dividends-to-date never fall (counts only; the amounts
 * stay in the gitignored report).
 */
function statementChecks(parsed: Parsed[]): [string, boolean, string][] {
  const statements = parsed.filter((p) => p.result?.docType === 'OFFSHORE_MONTHLY_STATEMENT');
  const read = statements.flatMap((p) => (p.result?.statement ? [p.result.statement] : []));
  const byDate = [...new Map(read.map((s) => [s.asOf, s])).values()].sort((a, b) => a.asOf.localeCompare(b.asOf));
  const drops = byDate.filter(
    (s, i) => i > 0 && new Decimal(s.dividendsToDateUSD).lt(byDate[i - 1]!.dividendsToDateUSD),
  );
  return [
    [
      'statements read (M6)',
      read.length === statements.length,
      `${read.length}/${statements.length}, ${byDate.length} months`,
    ],
    ['dividends to date never fall', drops.length === 0, `${drops.length} drops`],
  ];
}

/**
 * Spec §13 M2: store everything through the repository, build the Review list, and check what the user sees.
 * PDFs only → two "duplicate invoice" decisions naming the right files; resolving them keeps 1,848.
 * With the mbox → only information items (2 notices, 1 re-sent copy), nothing to decide.
 */
async function reviewChecks(
  parsed: Parsed[],
  cancellations: InvoiceCancellation[],
  withMail: boolean,
): Promise<[string, boolean, string][]> {
  const db = openDb(`harness-${Date.now()}`);
  try {
    const m2 = await reviewChecksOn(db, parsed, cancellations, withMail);
    console.log("\nM2 acceptance (Review, via the app's Dexie path)");
    for (const [name, ok, detail] of m2) console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(30)} ${detail}`);
    const m3 = await exportChecks(db);
    console.log('\nM3 acceptance (exports and backup on real data)');
    for (const [name, ok, detail] of m3) console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(30)} ${detail}`);
    const m4 = await ledgerChecks(db);
    console.log('\nM4 domain engine (lots / P&L on real data; counts only)');
    for (const [name, ok, detail] of m4) console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(30)} ${detail}`);
    const m5 = await dashboardChecks(db);
    console.log('\nM5 dashboard model on real data (counts only)');
    for (const [name, ok, detail] of m5) console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(30)} ${detail}`);
    return [...m2, ...m3, ...m4, ...m5];
  } finally {
    await db.delete();
  }
}

async function reviewChecksOn(
  db: EmidDB,
  parsed: Parsed[],
  cancellations: InvoiceCancellation[],
  withMail: boolean,
): Promise<[string, boolean, string][]> {
  {
    const importedAt = new Date().toISOString();
    for (const p of parsed) {
      if (!p.result || (p.kind !== 'parsed' && p.kind !== 'unsupported')) continue;
      const doc = toSourceDocument(
        p.id,
        true,
        { kind: p.kind, result: p.result },
        {
          fileName: p.fileName,
          fileSize: 0,
          importBatchId: 'harness',
          importedAt,
          ...(p.emailDate ? { emailDate: p.emailDate } : {}),
        },
      );
      await saveDocument(db, doc);
    }
    await saveCancellations(db, cancellations);
    const load = async (): Promise<{ items: ReviewItem[]; counted: number }> => {
      await reconcileLedger(db);
      const [docs, transactions, notices] = await Promise.all([
        db.documents.toArray(),
        db.transactions.toArray(),
        db.cancellations.toArray(),
      ]);
      const counted = transactions.filter((t) => !t.excludedReason && t.market === 'OFFSHORE').length;
      return { items: buildReviewItems({ docs, transactions, cancellations: notices }), counted };
    };
    const fileOf = async (id: string) => (await db.documents.get(id))?.fileName ?? '?';
    const describe = async (i: ReviewItem) =>
      `${i.kind}/${i.variant}/${i.severity} [${(await Promise.all(i.docIds.map(fileOf))).join(' | ')}]`;

    const first = await load();
    console.log('\nReview items:');
    for (const i of first.items) console.log('  ' + (await describe(i)));
    const kinds = count(first.items.map((i) => i.kind));
    const decide = countBySeverity(first.items).decide;
    if (withMail) {
      const onlyInfo = first.items.every((i) => i.severity === 'info');
      return [
        ['nothing to decide (with mbox)', decide === 0 && onlyInfo, `decide ${decide}`],
        [
          'notices shown as B ×2, re-sent D ×1',
          // Non-Dime files (J/NOT_DIME) are information about other mail, not about the ledger.
          kinds.B === 2 && kinds.D === 1 && first.items.filter((i) => i.variant !== 'NOT_DIME').length === 3,
          JSON.stringify(kinds),
        ],
      ];
    }
    const dupItems = first.items.filter((i) => i.kind === 'A' && i.severity === 'decide');
    const names = await Promise.all(dupItems.map(async (i) => (await Promise.all(i.docIds.map(fileOf))).join(' vs ')));
    const namedRight = dupItems.every((i) => i.docIds.length === 2) && names.every((n) => n.includes('.pdf'));
    for (const i of dupItems) await voidDocument(db, i.docIds[1]!, i.docIds[0]!);
    const after = await load();
    return [
      [
        'two duplicate-invoice decisions',
        dupItems.length === 2 && decide === 2,
        `A ${dupItems.length}, decide ${decide}`,
      ],
      ['decisions name both files', namedRight, names.join(' ; ')],
      [
        'after "use A, void B": 1,848',
        after.counted === TARGET.counted && countBySeverity(after.items).decide === 0,
        `${after.counted}, decide ${countBySeverity(after.items).decide}`,
      ],
    ];
  }
}

/**
 * Spec §13 M3 on real data: the Excel workbook reads back with every row and exact values, and backup → empty
 * database → restore gives the same fingerprint. The workbook and CSV go to local-fixtures/out/ (gitignored) so
 * they can be opened by hand in Excel / Numbers / LibreOffice.
 */
async function exportChecks(db: EmidDB): Promise<[string, boolean, string][]> {
  const th = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/i18n/th.json'), 'utf8')) as {
    tx: {
      col: Record<string, string>;
      doc: Record<string, string>;
      xlsx: Record<string, Record<string, string>>;
      export: { readme: [string, string][] };
    };
  };
  const docs = await db.documents.toArray();
  const rows = buildTxRows(await db.transactions.toArray(), new Map(docs.map((d) => [d.id, d])));
  const counted = rows.filter((r) => !r.excludedReason && r.market === 'OFFSHORE').length;
  const labels = {
    ...th.tx.col,
    ...Object.fromEntries(Object.entries(th.tx.doc).map(([k, v]) => [`doc.${k}`, v])),
    ...Object.fromEntries(
      Object.entries(th.tx.xlsx).flatMap(([sheet, keys]) => Object.entries(keys).map(([k, v]) => [`${sheet}.${k}`, v])),
    ),
  };
  const buf = await buildWorkbook({
    rows,
    docs: buildDocRows(docs),
    labels,
    readme: th.tx.export.readme,
    exportedAt: new Date().toISOString(),
    transactions: await db.transactions.toArray(),
  });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'emidnote-real.xlsx'), new Uint8Array(buf));
  fs.writeFileSync(
    path.join(OUT_DIR, 'emidnote-real.csv'),
    toCsv(rows, (k) => labels[k] ?? k),
  );

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const ws = wb.getWorksheet('Transactions')!;
  const raw = wb.getWorksheet('Raw')!;
  const rawThb = rows.every((r, i) => (raw.getRow(i + 2).getCell(12).value ?? '') === (r.totalThb ?? ''));
  // The workbook's numbers must add up to the exact Decimal total (only counts are printed, never amounts).
  const sum = rows.filter((r) => !r.excludedReason).reduce((s, r) => s.plus(r.totalThb ?? 0), new Decimal(0));
  const thbCol = EXPORT_COLUMNS.findIndex((c) => c.key === 'totalThb') + 1;
  let xlsxSum = 0;
  ws.eachRow((row, n) => {
    if (n > 1 && !row.font?.strike) xlsxSum += Number(row.getCell(thbCol).value ?? 0);
  });
  const sumsAgree = Math.abs(xlsxSum - sum.toNumber()) < 0.005;

  const before = await hashDatabase(db);
  const file = await backupFile(await exportBackup(db), 'harness passphrase');
  const target = openDb(`harness-restore-${Date.now()}`);
  try {
    await restoreBackup(target, await readBackupFile(file, 'harness passphrase'));
    const after = await hashDatabase(target);
    return [
      ['table rows: 1,848 counted', counted === TARGET.counted, `${counted} counted of ${rows.length}`],
      [
        'Excel reads back, exact values',
        ws.rowCount === rows.length + 1 && rawThb && sumsAgree,
        `${ws.rowCount - 1} rows, Σ THB ${sumsAgree ? 'matches' : 'DIFFERS'}`,
      ],
      ['backup→restore same hash', before === after, `${before.slice(0, 12)}… ${(file.length / 1024).toFixed(0)} KB`],
    ];
  } finally {
    await target.delete();
  }
}

/**
 * Spec §13 M4 on real data: FIFO and AVERAGE over every counted row. Amounts are never printed; the checks are the
 * spec §12 invariants (units never negative, cost and proceeds conserved exactly) plus how many sales found no lot.
 */
async function ledgerChecks(db: EmidDB): Promise<[string, boolean, string][]> {
  const txs: Transaction[] = (await db.transactions.toArray()).filter((t) => !t.excludedReason);
  const sum = (xs: readonly string[]) => xs.reduce((s, x) => s.plus(x), new Decimal(0));
  const W = Decimal.clone({ precision: 80 });
  const wsum = (xs: readonly string[]) => xs.reduce((s, x) => s.plus(x), new W(0));
  const out: [string, boolean, string][] = [];
  for (const method of ['FIFO', 'AVERAGE'] as const) {
    const r = runLedger({ transactions: txs, method });
    const opens = txs.filter((t) => ['BUY', 'REW', 'EXC'].includes(t.type));
    const closes = txs.filter((t) => ['SEL', 'EXP'].includes(t.type));
    const paid = wsum(opens.flatMap((t) => [t.gross.ccy, t.feeInclVat.ccy]));
    const costOk = wsum(r.matches.map((m) => m.costCcy))
      .plus(wsum(r.positions.map((p) => p.costBasisCcy)))
      .eq(paid);
    const net = wsum(
      closes.map((t) => new W(t.gross.ccy).minus(t.feeInclVat.ccy).minus(t.withholdingTax.ccy).toFixed()),
    );
    const proceedsOk = wsum(r.matches.map((m) => m.proceedsCcy))
      .plus(wsum(r.unmatched.map((u) => u.proceedsCcy)))
      .eq(net);
    const unitsOk =
      r.positions.every((p) => new Decimal(p.units).gt(0)) &&
      sum(r.matches.map((m) => m.units))
        .plus(sum(r.unmatched.map((u) => u.units)))
        .plus(sum(r.dust.filter((d) => d.kind === 'SHORT').map((d) => d.units)))
        .minus(sum(r.dust.filter((d) => d.kind === 'SWEPT').map((d) => d.units)))
        .eq(sum(closes.map((t) => t.units)));
    const kinds = r.warnings.reduce<Record<string, number>>((a, w) => ({ ...a, [w.kind]: (a[w.kind] ?? 0) + 1 }), {});
    out.push([
      `${method}: invariants hold`,
      costOk && proceedsOk && unitsOk,
      `cost ${costOk ? 'ok' : 'DIFF'}, proceeds ${proceedsOk ? 'ok' : 'DIFF'}, units ${unitsOk ? 'ok' : 'DIFF'}`,
    ]);
    out.push([
      `${method}: lots/sales`,
      true,
      `${opens.length} opens, ${closes.length} sales → ${r.matches.length} matches, ${r.positions.length} positions, ` +
        `unmatched sales ${r.unmatched.length}, warnings ${JSON.stringify(kinds)}`,
    ]);
  }
  return out;
}

/**
 * Spec §13 M5 on real data: the Dashboard model builds, its widgets agree with each other (heatmap = monthly =
 * cumulative = Σ buys, sankey balanced per ticker) and every number it draws is finite. Amounts are not printed.
 */
async function dashboardChecks(db: EmidDB): Promise<[string, boolean, string][]> {
  const txs = await db.transactions.toArray();
  const docs = await db.documents.toArray();
  const t0 = performance.now();
  const m = buildDashboard(
    txs,
    docs,
    { symbols: [], market: 'OFFSHORE', currency: 'THB' },
    new Date().toISOString().slice(0, 10),
  );
  const ms = performance.now() - t0;
  const close = (a: number, b: number) => Math.abs(a - b) < 0.01;
  const buys = txs.filter((t) => !t.excludedReason && t.market === 'OFFSHORE' && t.type === 'BUY');
  const buyTHB = buys.reduce((s, t) => s + Number(t.total.thb ?? 0), 0);
  const heat = m.heatmap.days.reduce((s, [, v]) => s + v, 0);
  const monthly = m.monthly.series.reduce((s, x) => s + x.data.reduce((a, b) => a + b, 0), 0);
  const into = new Map<string, number>();
  const out = new Map<string, number>();
  for (const l of m.sankey.links) {
    if (l.source === SANKEY_IN) into.set(l.target, l.value);
    else out.set(l.source, (out.get(l.source) ?? 0) + l.value);
  }
  const balanced = [...into].every(([k, v]) => Math.abs((out.get(k) ?? 0) - v) < 0.01);
  const finite = (xs: number[]) => xs.every(Number.isFinite);
  const allFinite =
    finite(m.dbi.points.flatMap((p) => [p.belowAvg, p.amountTHB])) &&
    finite(m.capital.thb) &&
    finite(m.fees.fee) &&
    finite(m.fx.days.map((d) => d[1])) &&
    finite(m.timeline.flatMap((r) => r.avg.map((a) => a[1])));
  return [
    [
      'model builds',
      !m.empty && m.kpis.buys === buys.length,
      `${m.kpis.buys} buys, ${m.kpis.tickers} tickers, ${ms.toFixed(0)}ms`,
    ],
    [
      'widgets agree with Σ buys',
      close(heat, buyTHB) && close(monthly, buyTHB) && close(m.monthly.cumulative.at(-1) ?? 0, buyTHB),
      'heatmap = monthly = cumulative',
    ],
    ['sankey balanced', balanced, `${into.size} tickers`],
    ['every drawn number finite', allFinite, `${m.dbi.points.length} DBI points, ${m.insights.length} insights`],
    (() => {
      // Ticker colours: one per ticker, all different, and the same when assigned again (spec: never shuffle).
      const list = tickersOf(txs);
      const store = assignColors(EMPTY_STORE, list);
      const colors = Object.values(store.auto).map((a) => a.color);
      const again = assignColors(EMPTY_STORE, [...list].reverse());
      const sectors = new Set(list.map((x) => x.sector)).size;
      return [
        'ticker colours unique, stable',
        new Set(colors).size === list.length && JSON.stringify(again) === JSON.stringify(store),
        `${list.length} tickers, ${sectors} sectors, ${list.filter((x) => x.sector === 'Unknown').length} unknown`,
      ] as [string, boolean, string];
    })(),
  ];
}

function count(xs: readonly string[]): Record<string, number> {
  return xs.reduce<Record<string, number>>((acc, x) => ({ ...acc, [x]: (acc[x] ?? 0) + 1 }), {});
}

main().catch((e: unknown) => {
  // Never print the error object as-is: pdf.js errors can echo options.
  console.error('harness failed:', e instanceof Error ? `${e.name}: ${e.message}` : 'unknown error');
  process.exitCode = 2;
});
