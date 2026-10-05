/** Writes synthetic fixtures for the e2e suite (fake data only). */
import fs from 'node:fs';
import path from 'node:path';
import { buildForeignPdf, buildNote } from '../fixtures/dimeFixture';
import { buildKkpStatement, fcdStatement, saveStatement } from '../fixtures/kkpFixture';
import { brokenTotal, dupCopy, dupOriginal, osNote, revisedSingle, single, threeRows } from '../fixtures/cases';

export const FIXTURE_DIR = path.resolve(import.meta.dirname, '.fixtures');
export const E2E_PASSWORD = '30041991'; // the example from Dime's own e-mails, not a real date of birth
export const OTHER_PASSWORD = '01011990';
export const PERF_FILES = Number(process.env.E2E_PERF_FILES ?? 1000);

function b64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64').replace(/.{76}/g, '$&\r\n');
}

function email(
  opts: { date: string; subject: string; html?: string; pdf?: { name: string; bytes: Uint8Array } },
  n: number,
): string {
  const lines = [
    `From ${1000 + n}@xxx Fri Aug 01 10:00:00 +0000 2025`,
    'From: Dime! <no-reply@dime.co.th>',
    `Subject: =?UTF-8?B?${Buffer.from(opts.subject).toString('base64')}?=`,
    `Date: ${opts.date}`,
    `Message-ID: <e2e-${n}@fixture.test>`,
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="xx"',
    '',
    '--xx',
    'Content-Type: text/html; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    b64(new TextEncoder().encode(opts.html ?? '<p>see attachment</p>')),
  ];
  if (opts.pdf) {
    lines.push(
      '--xx',
      'Content-Type: application/octet-stream',
      `Content-Disposition: attachment; filename="${opts.pdf.name}"`,
      'Content-Transfer-Encoding: base64',
      '',
      b64(opts.pdf.bytes),
    );
  }
  lines.push('--xx--', '', '');
  return lines.join('\r\n');
}

export default async function globalSetup(): Promise<void> {
  fs.rmSync(FIXTURE_DIR, { recursive: true, force: true });
  const pdfDir = path.join(FIXTURE_DIR, 'pdf');
  const perfDir = path.join(FIXTURE_DIR, 'perf');
  fs.mkdirSync(pdfDir, { recursive: true });
  fs.mkdirSync(perfDir, { recursive: true });
  const enc = { password: E2E_PASSWORD };

  for (const spec of [single, threeRows]) {
    fs.writeFileSync(
      path.join(pdfDir, `Dime_offshore_confirmationNote_${spec.taxInvoiceNo}.pdf`),
      await buildNote(spec, enc),
    );
  }
  fs.writeFileSync(path.join(pdfDir, 'newsletter.pdf'), await buildForeignPdf());

  // M9: KKP deposit statements (Dime! Save and FCD), password-protected like the real ones.
  const kkpDir = path.join(FIXTURE_DIR, 'kkp');
  fs.mkdirSync(kkpDir, { recursive: true });
  fs.writeFileSync(path.join(kkpDir, 'KKP_STATEMENT_save.pdf'), await buildKkpStatement(saveStatement, enc));
  fs.writeFileSync(path.join(kkpDir, 'KKP_STATEMENT_fcd.pdf'), await buildKkpStatement(fcdStatement, enc));

  // A Takeout-style mbox: two invoices with the same trades, and Dime's notice cancelling the second one.
  const orig = await buildNote(dupOriginal, enc);
  const copy = await buildNote(dupCopy, enc);
  const notice =
    `<p>Please ignore the Confirmation Note/Receipt/Tax Invoice No. ${dupCopy.taxInvoiceNo} attached on 21 July 2025, which the effective ` +
    `date is 18 July 2025, as the Order History is duplicate with Confirmation Note/Receipt/Tax Invoice No. ${dupOriginal.taxInvoiceNo}.</p>`;
  const mbox = [
    email(
      {
        date: 'Mon, 21 Jul 2025 09:00:00 +0700',
        subject: '[Dime!] ใบยืนยันการซื้อขาย',
        pdf: { name: `Dime_offshore_confirmationNote_${dupOriginal.taxInvoiceNo}.pdf`, bytes: orig },
      },
      1,
    ),
    email(
      {
        date: 'Mon, 21 Jul 2025 21:00:00 +0700',
        subject: '[Dime!] ใบยืนยันการซื้อขาย',
        pdf: { name: `Dime_offshore_confirmationNote_${dupCopy.taxInvoiceNo}.pdf`, bytes: copy },
      },
      2,
    ),
    email({ date: 'Thu, 31 Jul 2025 22:09:42 +0700', subject: '[Dime!] ใบยกเลิกใบกำกับภาษี', html: notice }, 3),
  ].join('');
  fs.writeFileSync(path.join(FIXTURE_DIR, 'Dime.mbox'), mbox);
  // Review C: the notice alone, before its PDF has been imported.
  fs.writeFileSync(
    path.join(FIXTURE_DIR, 'notice-only.mbox'),
    email({ date: 'Thu, 31 Jul 2025 22:09:42 +0700', subject: '[Dime!] ใบยกเลิกใบกำกับภาษี', html: notice }, 4),
  );

  // Review fixtures (spec §10.3.5): A duplicates without e-mails, E revision, F misprinted row, K other password.
  const review = path.join(FIXTURE_DIR, 'review');
  fs.mkdirSync(review, { recursive: true });
  const put = async (name: string, bytes: Promise<Uint8Array>) =>
    fs.writeFileSync(path.join(review, name), await bytes);
  await put(`Dime_offshore_confirmationNote_${dupOriginal.taxInvoiceNo}.pdf`, Promise.resolve(orig));
  await put(`Dime_offshore_confirmationNote_${dupCopy.taxInvoiceNo}.pdf`, Promise.resolve(copy));
  await put(`Dime_offshore_confirmationNote_${single.taxInvoiceNo}.pdf`, buildNote(single, enc));
  await put(`Dime_offshore_confirmationNote_${single.taxInvoiceNo}_revised.pdf`, buildNote(revisedSingle, enc));
  await put(`Dime_offshore_confirmationNote_${brokenTotal.taxInvoiceNo}.pdf`, buildNote(brokenTotal, enc));
  await put('Dime_offshore_confirmationNote_OTHER_ACCOUNT.pdf', buildNote(threeRows, { password: OTHER_PASSWORD }));

  // Many distinct notes for the responsiveness test (spec §13 M1: 1,000 files, no long main-thread task).
  for (let i = 0; i < PERF_FILES; i++) {
    const inv = `DIMEOS2025${String(1 + (i % 12)).padStart(2, '0')}15${String(900000 + i).padStart(6, '0')}`;
    const mm = String(1 + (i % 12)).padStart(2, '0');
    const spec = osNote(
      { inv, effective: `14/${mm}/2025`, issue: `15/${mm}/2025`, fx: '33.0000', asOf: `14 May 2025` },
      [
        {
          orderId: String(100000 + i * 2),
          settle: `15/${mm}/2025`,
          type: 'BUY',
          symbol: 'MSFT',
          mic: 'XNAS',
          units: '0.1000000',
          price: '400.00',
        },
        {
          orderId: String(100001 + i * 2),
          settle: `15/${mm}/2025`,
          type: 'BUY',
          symbol: 'KO',
          mic: 'XNYS',
          units: '1.0000000',
          price: '70.00',
        },
      ],
    );
    fs.writeFileSync(path.join(perfDir, `Dime_offshore_confirmationNote_${inv}.pdf`), await buildNote(spec, enc));
  }
}
