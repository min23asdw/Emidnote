import type { InvoiceCancellation } from '@/domain/types';
import { parseLongDate } from '@/parsers/dates';

export const CANCELLATION_PARSER_ID = 'dime.email.cancellation@1';

const INV = '(DIME(?:OS|TH)\\d{14,})';
const DATE_EN = '(\\d{1,2}\\s+[A-Za-z]+\\s+\\d{4})';
const DATE_TH = '(\\d{1,2}\\s+\\S+\\s+\\d{4})';

// English wording first (spec §4.6), Thai as fallback.
const CANCEL_EN = new RegExp(`Please ignore\\b.*?No\\.?\\s*${INV}.*?duplicate with\\b.*?No\\.?\\s*${INV}`, 's');
const CANCEL_EN_REF = new RegExp(`attached on ${DATE_EN},?\\s*which the effective date is ${DATE_EN}`, 's');
const CANCEL_TH = new RegExp(`ขอยกเลิก.*?เลขที่\\s*${INV}.*?ซ้ำกับ.*?เลขที่\\s*${INV}`, 's');
const CANCEL_TH_REF = new RegExp(`เมื่อวันที่\\s*${DATE_TH}\\s*ซึ่งเป็นรายการของวันที่คำสั่งมีผล\\s*${DATE_TH}`, 's');
const REISSUE_EN = new RegExp(
  `sent on ${DATE_EN} for transactions with an effective date of ${DATE_EN}.*?on ${DATE_EN} with the correct issue date of ${DATE_EN}`,
  's',
);
const REISSUE_TH = new RegExp(
  `จัดส่งทางอีเมลเมื่อวันที่\\s*${DATE_TH}\\s*ซึ่งเป็นรายการของวันที่คำสั่งมีผล\\s*${DATE_TH}.*?ฉบับใหม่เมื่อวันที่\\s*${DATE_TH}\\s*วันที่ออกใบกำกับภาษี\\s*${DATE_TH}`,
  's',
);
/**
 * A cancel/update word *and* a document or trade word. "ปรับปรุง" alone also matched "ปรับปรุงข้อมูลส่วนตัว / Update
 * Personal Information" (found in a 2026 export), which is not about any document.
 */
const NOTICE_ACTION = /ยกเลิก|ปรับปรุง|cancel|update/i;
const NOTICE_TOPIC = /ใบกำกับ|ใบยืนยัน|รายการ|การซื้อขาย|invoice|confirmation|order|trade/i;
const isNoticeSubject = (subject: string): boolean => NOTICE_ACTION.test(subject) && NOTICE_TOPIC.test(subject);

export type CancellationFields = Omit<InvoiceCancellation, 'id' | 'emailDate' | 'status' | 'resolvedDocumentId'>;

const EVIDENCE_MAX = 500;
/** The sentences the parser relied on (spec §10.3.6): English first, then Thai, never the whole e-mail. */
function evidence(...matches: (RegExpExecArray | null)[]): string | undefined {
  const parts = matches.filter((m): m is RegExpExecArray => !!m).map((m) => m[0].trim());
  const text = [...new Set(parts)].join(' / ');
  return text ? text.slice(0, EVIDENCE_MAX) : undefined;
}

function ref(a: string | undefined, b: string | undefined): { first: string; second: string } | undefined {
  const first = a ? parseLongDate(a) : undefined;
  const second = b ? parseLongDate(b) : undefined;
  return first && second ? { first, second } : undefined;
}

/**
 * Spec §4.6 `dime.email.cancellation@1`: read an attachment-less Dime notice. Returns undefined for emails that are
 * not cancel/update notices; returns kind 'UNKNOWN' for notices whose wording does not match (kept for Review).
 */
export function parseCancellationText(subject: string, text: string): CancellationFields | undefined {
  const body = text.replace(/\s+/g, ' ');
  const dupEn = CANCEL_EN.exec(body);
  const dupTh = CANCEL_TH.exec(body);
  const dup = dupEn ?? dupTh;
  if (dup) {
    const evidenceText = evidence(dupEn, dupTh);
    const r = CANCEL_EN_REF.exec(body) ?? CANCEL_TH_REF.exec(body);
    const sent = ref(r?.[1], r?.[2]);
    return {
      kind: 'CANCEL_DUPLICATE',
      cancelledInvoiceNo: dup[1],
      duplicateOfInvoiceNo: dup[2],
      ...(sent ? { cancelledRef: { sentDate: sent.first, effectiveDate: sent.second } } : {}),
      ...(evidenceText ? { evidenceText } : {}),
      subject,
    };
  }
  const reEn = REISSUE_EN.exec(body);
  const reTh = REISSUE_TH.exec(body);
  const re = reEn ?? reTh;
  if (re) {
    const evidenceText = evidence(reEn, reTh);
    const cancelled = ref(re[1], re[2]);
    const replacement = ref(re[3], re[4]);
    if (cancelled && replacement) {
      return {
        kind: 'REISSUED',
        cancelledRef: { sentDate: cancelled.first, effectiveDate: cancelled.second },
        replacementRef: { sentDate: replacement.first, issueDate: replacement.second },
        ...(evidenceText ? { evidenceText } : {}),
        subject,
      };
    }
  }
  return isNoticeSubject(subject) ? { kind: 'UNKNOWN', subject } : undefined;
}

/** Strip an HTML email body to text (no DOM needed, so it also runs in workers and Node). */
export function htmlToText(html: string): string {
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}
