import { describe, expect, it, vi } from 'vitest';
import PostalMime from 'postal-mime';
import { htmlToText, parseCancellationText } from '@/email/cancellation';
import { MboxSplitter, MAX_MESSAGE_BYTES } from '@/email/mbox';
import { isDimeHeader, readDimeEmail, readEmlFile } from '@/email/dimeEmail';

// Wording follows the two real notices (spec §4.6); invoice numbers and dates are fake.
const CANCEL_EN =
  'Dear customer Please ignore the Confirmation Note/Receipt/Tax Invoice No. DIMEOS20250721000909 attached on 21 July 2025, ' +
  'which the effective date is 18 July 2025, as the Order History is duplicate with Confirmation Note/Receipt/Tax Invoice No. ' +
  'DIMEOS20250721000808. The password is your date of birth in DDMMYYYY format.';
const CANCEL_TH =
  'บริษัทหลักทรัพย์ เคเคพี ไดม์ จำกัด ขอยกเลิกใบยืนยันการซื้อขาย/ใบเสร็จรับเงิน/ใบกำกับภาษีรูปแบบอิเล็กทรอนิกส์ เลขที่ DIMEOS20250721000909 ' +
  'เนื่องจากเอกสารเดิมที่แนบไปทางอีเมลเมื่อวันที่ 21 กรกฎาคม 2568 ซึ่งเป็นรายการของวันที่คำสั่งมีผล 18 กรกฎาคม 2568 ซ้ำกับใบยืนยันการซื้อขาย/ใบเสร็จรับเงิน/ใบกำกับภาษีรูปแบบอิเล็กทรอนิกส์ เลขที่ DIMEOS20250721000808';
const REISSUE_EN =
  'Please disregard the Confirmation Note/Receipt/Tax Invoice attached to the email sent on 1 January 2026 for transactions with an ' +
  'effective date of 30 December 2025 as the document issue date was incorrect. KKP Dime has already sent the corrected Confirmation ' +
  'Note/Receipt/Tax Invoice for the same transactions on 23 January 2026 with the correct issue date of 31 December 2025.';
const REISSUE_TH =
  'ขอยกเลิกใบยืนยันการซื้อขาย ที่จัดส่งทางอีเมลเมื่อวันที่ 1 มกราคม 2569 ซึ่งเป็นรายการของวันที่คำสั่งมีผล 30 ธันวาคม 2568 ' +
  'เนื่องจากข้อมูลวันที่ออกใบกำกับภาษีไม่ถูกต้อง และได้จัดส่งใบยืนยันการซื้อขายของรายการดังกล่าวฉบับใหม่เมื่อวันที่ 23 มกราคม 2569 วันที่ออกใบกำกับภาษี 31 ธันวาคม 2568';

describe('dime.email.cancellation@1', () => {
  it('reads a CANCEL_DUPLICATE notice (English, with Thai fallback)', () => {
    const expected = {
      kind: 'CANCEL_DUPLICATE',
      cancelledInvoiceNo: 'DIMEOS20250721000909',
      duplicateOfInvoiceNo: 'DIMEOS20250721000808',
      cancelledRef: { sentDate: '2025-07-21', effectiveDate: '2025-07-18' },
    };
    expect(parseCancellationText('[Dime!] ใบยกเลิกใบกำกับภาษี', CANCEL_EN)).toMatchObject(expected);
    expect(parseCancellationText('[Dime!] ใบยกเลิกใบกำกับภาษี', CANCEL_TH)).toMatchObject(expected);
  });

  it('reads a REISSUED notice that only quotes dates', () => {
    const expected = {
      kind: 'REISSUED',
      cancelledRef: { sentDate: '2026-01-01', effectiveDate: '2025-12-30' },
      replacementRef: { sentDate: '2026-01-23', issueDate: '2025-12-31' },
    };
    expect(parseCancellationText('Updated Confirmation Note', REISSUE_EN)).toMatchObject(expected);
    expect(parseCancellationText('แจ้งปรับปรุงใบยืนยันการซื้อขาย', REISSUE_TH)).toMatchObject(expected);
  });

  it('keeps unreadable cancel/update notices as UNKNOWN and ignores other mail', () => {
    expect(parseCancellationText('[Dime!] แจ้งยกเลิกรายการ', 'ข้อความรูปแบบใหม่')).toEqual({
      kind: 'UNKNOWN',
      subject: '[Dime!] แจ้งยกเลิกรายการ',
    });
    expect(parseCancellationText('[Dime!] โปรโมชั่น', 'ข่าวสาร')).toBeUndefined();
    // "ปรับปรุง" about personal details is not a document notice (real 2026 export)
    expect(parseCancellationText('ปรับปรุงข้อมูลส่วนตัว/Update Personal Information', 'ข้อมูลของคุณ')).toBeUndefined();
    expect(
      parseCancellationText('[Dime!] ใบยกเลิกใบกำกับภาษี | Cancellation Tax Invoice No.', 'ข้อความรูปแบบใหม่'),
    ).toMatchObject({ kind: 'UNKNOWN' });
  });

  it('strips HTML to text', () => {
    expect(htmlToText('<style>p{}</style><p>a&nbsp;b</p><div>c &amp; d</div>')).toBe('a b\n c & d');
  });
});

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

function split(text: string, chunkSize = 7): string[] {
  const out: string[] = [];
  const s = new MboxSplitter((raw) => out.push(dec(raw)));
  const bytes = enc(text);
  for (let i = 0; i < bytes.length; i += chunkSize) s.push(bytes.subarray(i, i + chunkSize));
  s.end();
  return out;
}

describe('MboxSplitter', () => {
  const mbox = (eol: string) =>
    [
      'From 1@xxx Fri Sep 04 10:47:05 +0000 2026',
      'Subject: one',
      '',
      'body 1',
      '>From the start of a body line',
      '',
      'From 2@xxx Fri Sep 04 10:48:05 +0000 2026',
      'Subject: two',
      '',
      'body 2',
      '',
    ].join(eol);

  it('splits on "From " after a blank line, LF and CRLF alike, across chunk boundaries', () => {
    const lf = split(mbox('\n'));
    const crlf = split(mbox('\r\n'), 5).map((m) => m.replace(/\r\n/g, '\n'));
    expect(lf).toHaveLength(2);
    expect(crlf).toEqual(lf);
    expect(lf[1]).toBe('Subject: two\n\nbody 2\n');
  });

  it('E2: splits on a strict From_ line even without a preceding blank line, but not on prose', () => {
    const text = [
      'From 1@xxx Fri Sep 04 10:47:05 +0000 2026',
      'Subject: one',
      '',
      'body 1',
      'From me to you',
      'From MAILER-DAEMON Fri Sep  4 10:48:05 2026',
      'Subject: two',
      '',
      'body 2',
      '',
    ].join('\n');
    const out = split(text);
    expect(out).toHaveLength(2);
    expect(out[0]).toBe('Subject: one\n\nbody 1\nFrom me to you\n');
    expect(out[1]).toBe('Subject: two\n\nbody 2\n');
  });

  it('un-escapes mboxrd ">From " lines and does not split on them', () => {
    expect(split(mbox('\n'))[0]).toBe('Subject: one\n\nbody 1\nFrom the start of a body line\n');
  });

  it('skips messages over the size limit', () => {
    const out: Uint8Array[] = [];
    const s = new MboxSplitter((raw) => out.push(raw));
    s.push(enc('From a\nFrom: no-reply@dime.co.th\nSubject: big\n\n'));
    const line = new Uint8Array(1024 * 1024).fill(0x41);
    line[line.length - 1] = 0x0a;
    for (let i = 0; i <= MAX_MESSAGE_BYTES / line.length; i++) s.push(line);
    s.push(enc('\nFrom b\nSubject: small\n\nok\n'));
    s.end();
    expect(s.stats).toEqual({ messages: 1, oversized: 1 });
    expect(dec(out[0]!)).toContain('Subject: small');
  });
});

function eml(opts: { from: string; subject: string; body?: string; html?: string; pdfName?: string }): Uint8Array {
  const parts = [
    `From: ${opts.from}`,
    `Subject: ${opts.subject}`,
    'Date: Fri, 01 Aug 2025 10:00:00 +0700',
    'Message-ID: <fixture-1@example.test>',
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="b1"',
    '',
    '--b1',
    `Content-Type: ${opts.html ? 'text/html' : 'text/plain'}; charset=utf-8`,
    'Content-Transfer-Encoding: base64',
    '',
    btoa(String.fromCharCode(...enc(opts.html ?? opts.body ?? ''))),
  ];
  if (opts.pdfName) {
    parts.push(
      '--b1',
      'Content-Type: application/octet-stream',
      `Content-Disposition: attachment; filename="${opts.pdfName}"`,
      'Content-Transfer-Encoding: base64',
      '',
      btoa('%PDF-1.4 fake'),
    );
  }
  parts.push('--b1--', '');
  return enc(parts.join('\r\n'));
}

/** What Outlook on the web saves: the user's own draft with e-mails attached as message/rfc822. */
function wrapper(boundary: string, emails: Uint8Array[]): Uint8Array {
  const head = ['Subject: test', 'MIME-Version: 1.0', `Content-Type: multipart/mixed; boundary="${boundary}"`, ''];
  const parts = emails.flatMap((e) => [
    `--${boundary}`,
    'Content-Type: message/rfc822',
    'Content-Disposition: attachment',
    '',
    dec(e),
  ]);
  return enc([...head, ...parts, `--${boundary}--`, ''].join('\r\n'));
}

describe('readDimeEmail (guide B3)', () => {
  it('prefilters on From dime.co.th or an encoded [Dime!] subject', () => {
    expect(isDimeHeader(enc('From: Dime! <no-reply@dime.co.th>\r\nSubject: x\r\n\r\n'))).toBe(true);
    const encoded = `=?UTF-8?B?${btoa('[Dime!] test')}?=`;
    expect(isDimeHeader(enc(`From: someone@else.test\r\nSubject: ${encoded}\r\n\r\n`))).toBe(true);
    expect(isDimeHeader(enc('From: news@shop.test\r\nSubject: Sale\r\n\r\n'))).toBe(false);
    expect(isDimeHeader(enc('From: x@dime.co.th.evil.test\r\nSubject: Sale\r\n\r\n'))).toBe(false);
    expect(isDimeHeader(enc('From: no-reply@mail.dime.co.th\r\nSubject: x\r\n\r\n'))).toBe(true);
  });

  it('keeps .pdf attachments sent as application/octet-stream, with e-mail metadata', async () => {
    const r = await readDimeEmail(
      eml({
        from: 'Dime! <no-reply@dime.co.th>',
        subject: '[Dime!] note',
        body: 'see attachment',
        pdfName: 'Dime_offshore_confirmationNote_DIMEOS20250801000001.pdf',
      }),
    );
    expect(r.kind).toBe('pdfs');
    if (r.kind !== 'pdfs') return;
    expect(r.pdfs[0]).toMatchObject({
      fileName: 'Dime_offshore_confirmationNote_DIMEOS20250801000001.pdf',
      emailDate: '2025-08-01T03:00:00.000Z',
      emailMessageId: '<fixture-1@example.test>',
    });
    expect(dec(r.pdfs[0]!.bytes)).toBe('%PDF-1.4 fake');
  });

  it('turns an attachment-less HTML notice into an UNRESOLVED InvoiceCancellation', async () => {
    const r = await readDimeEmail(
      eml({ from: 'Dime! <no-reply@dime.co.th>', subject: '[Dime!] ใบยกเลิกใบกำกับภาษี', html: `<p>${CANCEL_EN}</p>` }),
    );
    expect(r.kind).toBe('cancellation');
    if (r.kind !== 'cancellation') return;
    expect(r.cancellation).toMatchObject({
      kind: 'CANCEL_DUPLICATE',
      status: 'UNRESOLVED',
      emailDate: '2025-08-01T03:00:00.000Z',
    });
    expect(r.cancellation.id).toMatch(/^[0-9a-f]{64}$/);
  });

  it('reads the e-mails an Outlook wrapper .eml carries (guide: Outlook, experimental)', async () => {
    const dime = eml({ from: 'Dime! <no-reply@dime.co.th>', subject: '[Dime!] note', body: 'x', pdfName: 'a.pdf' });
    const shop = eml({ from: 'news@shop.test', subject: 'Sale', body: 'x', pdfName: 'flyer.pdf' });
    const forwarded = wrapper('w2', [dime]); // a forwarded e-mail inside the wrapper
    const r = await readEmlFile(wrapper('w1', [dime, shop, forwarded]));
    expect(r.map((x) => x.kind)).toEqual(['pdfs', 'not_dime', 'pdfs']);
    if (r[0]?.kind !== 'pdfs') return;
    expect(r[0].pdfs[0]).toMatchObject({ fileName: 'a.pdf', emailDate: '2025-08-01T03:00:00.000Z' });
  });

  it('E1: one malformed inner e-mail is skipped and reported, the rest of the wrapper is kept', async () => {
    const good = eml({ from: 'Dime! <no-reply@dime.co.th>', subject: '[Dime!] ok', body: 'x', pdfName: 'a.pdf' });
    const bad = eml({ from: 'Dime! <no-reply@dime.co.th>', subject: '[Dime!] BOOM', body: 'x', pdfName: 'b.pdf' });
    const realParse = PostalMime.parse.bind(PostalMime);
    const spy = vi.spyOn(PostalMime, 'parse').mockImplementation((raw, opts) => {
      const head = new TextDecoder('latin1').decode(raw as Uint8Array).slice(0, 200);
      if (head.startsWith('From:') && head.includes('BOOM')) return Promise.reject(new Error('malformed'));
      return realParse(raw, opts);
    });
    try {
      const r = await readEmlFile(wrapper('w1', [good, bad, good]));
      expect(r.map((x) => x.kind)).toEqual(['pdfs', 'unreadable', 'pdfs']);
    } finally {
      spy.mockRestore();
    }
  });

  it('reads a plain .eml as one e-mail and stops unwrapping past two levels', async () => {
    const dime = eml({ from: 'Dime! <no-reply@dime.co.th>', subject: '[Dime!] note', body: 'x', pdfName: 'a.pdf' });
    expect((await readEmlFile(dime)).map((x) => x.kind)).toEqual(['pdfs']);
    expect(await readEmlFile(eml({ from: 'news@shop.test', subject: 'Sale', body: 'x' }))).toEqual([
      { kind: 'not_dime' },
    ]);
    const deep = wrapper('w1', [wrapper('w2', [wrapper('w3', [dime])])]);
    expect(await readEmlFile(deep)).toEqual([{ kind: 'not_dime' }]);
  });

  it('drops mail that is not from Dime without parsing it', async () => {
    expect(
      await readDimeEmail(eml({ from: 'news@shop.test', subject: 'Sale', body: 'x', pdfName: 'flyer.pdf' })),
    ).toEqual({ kind: 'not_dime' });
  });
});
