import { describe, expect, it } from 'vitest';
import { htmlToText, parseCancellationText } from '@/email/cancellation';
import { isDimeHeader, readDimeEmail } from '@/email/dimeEmail';

/** Malformed and hostile notices: what must NOT be read as a cancellation, and what is kept exactly. */

const SUBJECT = '[Dime!] ใบยกเลิกใบกำกับภาษี';
const notice = (a: string, b: string, sent = '21 July 2025', eff = '18 July 2025') =>
  `Please ignore the Confirmation Note No. ${a} attached on ${sent}, which the effective date is ${eff}, ` +
  `as the Order History is duplicate with Confirmation Note No. ${b}.`;

describe('cancellation notice wording', () => {
  it('keeps the invoice numbers in the order written: the first is cancelled, the second is the original', () => {
    const r = parseCancellationText(SUBJECT, notice('DIMEOS20250721000909', 'DIMETH20250721000808'));
    expect(r).toMatchObject({
      kind: 'CANCEL_DUPLICATE',
      cancelledInvoiceNo: 'DIMEOS20250721000909',
      duplicateOfInvoiceNo: 'DIMETH20250721000808',
      subject: SUBJECT,
    });
  });

  it('records the sentences it relied on, trimmed and bounded, never the whole mail', () => {
    const r = parseCancellationText(SUBJECT, `Hello ${notice('DIMEOS20250721000909', 'DIMEOS20250721000808')} Bye bye`);
    expect(r?.evidenceText).toMatch(/^Please ignore the Confirmation Note No\. DIMEOS20250721000909/);
    expect(r?.evidenceText).toMatch(/DIMEOS20250721000808\.?$/);
    expect(r?.evidenceText).not.toContain('Hello');
    expect(r?.evidenceText).not.toContain('Bye');
    const long = `Please ignore ${'x'.repeat(2000)} No. DIMEOS20250721000909 y duplicate with ${'z'.repeat(2000)} No. DIMEOS20250721000808`;
    expect(parseCancellationText(SUBJECT, long)?.evidenceText).toHaveLength(500);
  });

  it('does not accept a short or foreign invoice number; the notice is kept as UNKNOWN for Review', () => {
    for (const [a, b] of [
      ['DIMEOS123', 'DIMEOS20250721000808'],
      ['DIMEOS20250721000909', 'INV20250721000808'],
      ['DIMEXX20250721000909', 'DIMEOS20250721000808'],
    ] as const) {
      expect(parseCancellationText(SUBJECT, notice(a, b))).toEqual({ kind: 'UNKNOWN', subject: SUBJECT });
    }
  });

  it('keeps the cancellation but drops the dates when a date is impossible', () => {
    const r = parseCancellationText(
      SUBJECT,
      notice('DIMEOS20250721000909', 'DIMEOS20250721000808', '31 February 2025'),
    );
    expect(r?.kind).toBe('CANCEL_DUPLICATE');
    expect(r).not.toHaveProperty('cancelledRef');
  });

  it('a subject needs both an action and a topic word to be a notice', () => {
    expect(parseCancellationText('[Dime!] Cancel your newsletter', 'x')).toBeUndefined();
    expect(parseCancellationText('[Dime!] Trade ideas this week', 'x')).toBeUndefined();
    expect(parseCancellationText('[Dime!] Update: trade confirmation', 'x')).toEqual({
      kind: 'UNKNOWN',
      subject: '[Dime!] Update: trade confirmation',
    });
    expect(parseCancellationText('', '')).toBeUndefined();
  });

  it('a reissue notice with an impossible date is not read as REISSUED', () => {
    const text =
      'sent on 1 January 2026 for transactions with an effective date of 30 February 2025 ... on 23 January 2026 ' +
      'with the correct issue date of 31 December 2025';
    expect(parseCancellationText('Updated Confirmation Note', text)).toEqual({
      kind: 'UNKNOWN',
      subject: 'Updated Confirmation Note',
    });
  });
});

describe('htmlToText', () => {
  // BUG: src/email/cancellation.ts htmlToText decodes &amp; before &lt;, so "&amp;lt;" (the literal text "&lt;")
  // comes out as "<" (double decoding).
  it.fails('decodes an escaped entity only once', () => {
    expect(htmlToText('<p>x&amp;lt;</p>')).toBe('x&lt;');
  });

  it('decodes entities and keeps line breaks of block elements', () => {
    expect(htmlToText('<p>a &lt;b&gt; &quot;c&quot; &#3585;</p><p>x</p>')).toBe('a <b> "c" ก\n x');
    expect(htmlToText('line1<br/>line2<br>line3')).toBe('line1\nline2\nline3');
    expect(htmlToText('<script>alert(1)</script>safe')).toBe('safe');
    expect(htmlToText('')).toBe('');
  });
});

describe('sender checks', () => {
  const eml = (from: string, subject = 'Hello') =>
    new TextEncoder().encode(`From: ${from}\r\nSubject: ${subject}\r\nMessage-ID: <m1@x>\r\n\r\nbody`);

  it('accepts dime.co.th and its subdomains only', () => {
    expect(isDimeHeader(eml('Dime <no-reply@dime.co.th>'))).toBe(true);
    expect(isDimeHeader(eml('no-reply@mail.dime.co.th'))).toBe(true);
    expect(isDimeHeader(eml('no-reply@dime.co.th.evil.test'))).toBe(false);
    expect(isDimeHeader(eml('no-reply@notdime.co.th'))).toBe(false);
    expect(isDimeHeader(eml('no-reply@dime.co.thx'))).toBe(false);
    expect(isDimeHeader(eml('a@b.test', '[Dime!] statement'))).toBe(true);
    expect(isDimeHeader(eml('a@b.test', 'Re: [Dime!] statement'))).toBe(false);
  });

  it('a body line that merely says "From: x@dime.co.th" does not make a stranger Dime', () => {
    const raw = new TextEncoder().encode('From: a@b.test\r\nSubject: hi\r\n\r\nFrom: x@dime.co.th\r\n');
    expect(isDimeHeader(raw)).toBe(false);
  });

  it('a Dime mail with no PDF and no notice wording is other_notice, and is never a cancellation', async () => {
    expect(await readDimeEmail(eml('a@dime.co.th', 'Weekly news'))).toEqual({ kind: 'other_notice' });
  });

  it('sanitises path characters in an attachment name', async () => {
    const raw = new TextEncoder().encode(
      [
        'From: a@dime.co.th',
        'Subject: [Dime!] doc',
        'MIME-Version: 1.0',
        'Content-Type: multipart/mixed; boundary="b"',
        '',
        '--b',
        'Content-Type: application/octet-stream; name="a.pdf"',
        'Content-Disposition: attachment; filename="a/b:c*d?.pdf"',
        'Content-Transfer-Encoding: base64',
        '',
        'JVBERi0xLjQ=',
        '--b--',
        '',
      ].join('\r\n'),
    );
    const r = await readDimeEmail(raw);
    expect(r.kind).toBe('pdfs');
    if (r.kind === 'pdfs') {
      expect(r.pdfs[0]!.fileName).toBe('a_b_c_d_.pdf');
      expect(new TextDecoder().decode(r.pdfs[0]!.bytes)).toBe('%PDF-1.4');
    }
  });
});
