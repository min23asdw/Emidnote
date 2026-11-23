import PostalMime from 'postal-mime';
import type { InvoiceCancellation } from '@/domain/types';
import { sha256Hex } from '@/lib/hash';
import { htmlToText, parseCancellationText } from './cancellation';

export const SUBJECT_PREFIX = '[Dime!]';
/** The address domain must be dime.co.th (or a subdomain), not merely contain it (x@dime.co.th.evil.test). */
const SENDER_RE = /@([a-z0-9-]+\.)*dime\.co\.th\s*(>|$)/im;

export interface EmailPdf {
  fileName: string;
  bytes: Uint8Array;
  emailDate?: string;
  emailMessageId?: string;
  emailSubject?: string;
}

export type DimeEmailResult =
  | { kind: 'not_dime' }
  | { kind: 'pdfs'; pdfs: EmailPdf[] }
  | { kind: 'cancellation'; cancellation: InvoiceCancellation }
  | { kind: 'other_notice' }
  /** A mail inside an Outlook wrapper that could not be parsed; it was skipped, the others were kept. */
  | { kind: 'unreadable' };

const UNSAFE_CHARS = /[\\/:*?"<>|\r\n]/g;

function headerBlock(raw: Uint8Array): string {
  // Header ends at the first empty line; latin1 keeps bytes 1:1 (guide B3 HeaderPrefilter).
  const limit = Math.min(raw.length, 64 * 1024);
  let end = limit;
  for (let i = 0; i < limit - 1; i++) {
    if (raw[i] === 0x0a && (raw[i + 1] === 0x0a || (raw[i + 1] === 0x0d && raw[i + 2] === 0x0a))) {
      end = i;
      break;
    }
  }
  return new TextDecoder('latin1').decode(raw.subarray(0, end));
}

function decodeEncodedWords(s: string): string {
  return s.replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (_, charset: string, enc: string, text: string) => {
    try {
      const bytes =
        enc.toUpperCase() === 'B'
          ? Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
          : Uint8Array.from(
              text
                .replace(/_/g, ' ')
                .replace(/=([0-9A-F]{2})/gi, (_m, h: string) => String.fromCharCode(parseInt(h, 16))),
              (c) => c.charCodeAt(0),
            );
      return new TextDecoder(charset).decode(bytes);
    } catch {
      return text;
    }
  });
}

/** Guide B3 HeaderPrefilter: From contains dime.co.th, or the decoded Subject starts with [Dime!]. */
export function isDimeHeader(raw: Uint8Array): boolean {
  const unfolded = headerBlock(raw).replace(/\r?\n[ \t]+/g, ' ');
  const from = /^from:(.*)$/im.exec(unfolded)?.[1] ?? '';
  const subjectRaw = /^subject:(.*)$/im.exec(unfolded)?.[1] ?? '';
  const subject = decodeEncodedWords(subjectRaw.replace(/\?=\s+=\?/g, '?==?')).trim();
  return SENDER_RE.test(from) || subject.startsWith(SUBJECT_PREFIX);
}

function toIsoDate(date: string | undefined): string | undefined {
  if (!date) return undefined;
  const t = Date.parse(date);
  return Number.isNaN(t) ? undefined : new Date(t).toISOString();
}

/** Read one email. Non-Dime mail is dropped before it is parsed; email bodies are never stored (guide B4). */
export async function readDimeEmail(raw: Uint8Array): Promise<DimeEmailResult> {
  if (!isDimeHeader(raw)) return { kind: 'not_dime' };
  const email = await PostalMime.parse(raw);
  const emailDate = toIsoDate(email.date);
  const meta = {
    ...(emailDate ? { emailDate } : {}),
    ...(email.messageId ? { emailMessageId: email.messageId } : {}),
    ...(email.subject ? { emailSubject: email.subject } : {}),
  };
  // Filter by .pdf name, never by MIME type: Dime sends application/octet-stream (guide B1).
  const pdfs = email.attachments
    .filter((a) => /\.pdf$/i.test(a.filename ?? ''))
    .map((a) => ({
      fileName: (a.filename ?? 'document.pdf').replace(UNSAFE_CHARS, '_'),
      bytes: typeof a.content === 'string' ? new TextEncoder().encode(a.content) : new Uint8Array(a.content),
      ...meta,
    }));
  if (pdfs.length > 0) return { kind: 'pdfs', pdfs };

  const text = email.text?.trim() ? email.text : htmlToText(email.html ?? '');
  const fields = parseCancellationText(email.subject ?? '', text);
  if (!fields) return { kind: 'other_notice' };
  const id = await sha256Hex(new TextEncoder().encode(email.messageId ?? headerBlock(raw)));
  return {
    kind: 'cancellation',
    cancellation: { ...fields, id, emailDate: emailDate ?? '', status: 'UNRESOLVED' },
  };
}

/** Outlook's wrapper (a draft or a "forward as attachment") holding e-mails, which may hold forwarded ones too. */
const MAX_WRAP_DEPTH = 2;
const RFC822_RE = /message\/rfc822/i;

/**
 * Read one .eml file: a Dime e-mail, or an e-mail that only carries other e-mails as attachments (the Outlook way to
 * export many at once). The wrapper is the user's own e-mail, so its sender is not checked; each e-mail inside is read
 * like any other, and anything not from Dime is still dropped. One result per e-mail found.
 */
export async function readEmlFile(raw: Uint8Array, depth = 0): Promise<DimeEmailResult[]> {
  if (isDimeHeader(raw)) return [await readDimeEmail(raw)];
  // Cheap check first, so ordinary mail is not parsed (guide B3).
  if (depth >= MAX_WRAP_DEPTH || !RFC822_RE.test(new TextDecoder('latin1').decode(raw))) return [{ kind: 'not_dime' }];
  const wrapper = await PostalMime.parse(raw, { forceRfc822Attachments: true });
  const inner = wrapper.attachments.filter((a) => RFC822_RE.test(a.mimeType) && typeof a.content !== 'string');
  if (inner.length === 0) return [{ kind: 'not_dime' }];
  const results: DimeEmailResult[] = [];
  for (const a of inner) {
    try {
      results.push(...(await readEmlFile(new Uint8Array(a.content as ArrayBuffer), depth + 1)));
    } catch {
      results.push({ kind: 'unreadable' }); // one bad inner mail must not lose the rest of the wrapper
    }
  }
  return results;
}
