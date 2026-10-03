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
        if (r.kind !== 'not_dime') dime++;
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
    ['no failed/unknown PDFs', failed.length === 0, `${failed.length}`],
  ];
  console.log('\nM1 acceptance');
  for (const [name, ok, detail] of checks) console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(30)} ${detail}`);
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
  process.exitCode = checks.every(([, ok]) => ok) ? 0 : 1;
}

function count(xs: readonly string[]): Record<string, number> {
  return xs.reduce<Record<string, number>>((acc, x) => ({ ...acc, [x]: (acc[x] ?? 0) + 1 }), {});
}

main().catch((e: unknown) => {
  // Never print the error object as-is: pdf.js errors can echo options.
  console.error('harness failed:', e instanceof Error ? `${e.name}: ${e.message}` : 'unknown error');
  process.exitCode = 2;
});
