import type { SourceDocument } from '@/domain/types';
import { cleanMessage, formatTrace } from '@/parsers/trace';
import type { ReviewItem } from './items';
import { traceCode } from './trace';

export const REPORT_TO = 'pongsakorn_career@outlook.com';
const MAILTO_LIMIT = 1800;

/**
 * Everything the maintainer needs to debug the problems on Review, with nothing private in it: no file names, ids,
 * dates, names, account numbers, amounts or fund names. Files are numbered by their order here ("file 1"); text
 * from a file only appears as a shape (digits 9, letters A/a). It is plain text, so the person can read it all
 * before sending.
 */
export function buildReport(items: readonly ReviewItem[], docs: ReadonlyMap<string, SourceDocument>): string {
  const ids = [...new Set(items.flatMap((i) => i.docIds))].filter((id) => docs.has(id));
  const no = new Map(ids.map((id, n) => [id, n + 1]));
  const L: string[] = [];
  L.push('Emidnote problem report (no personal data: file names, numbers and amounts are left out)');
  L.push(`items=${items.length} files=${ids.length}`);
  L.push('');
  L.push('== Problems ==');
  items.forEach((i, n) => {
    const files = i.docIds.map((id) => no.get(id)).filter((x) => x !== undefined);
    const rules = [...new Set(i.issues.map((x) => x.rule))].join(',') || '-';
    L.push(
      `#${n + 1} kind=${i.kind} variant=${i.variant} severity=${i.severity}${i.handled ? ' handled' : ''} rules=${rules} files=${files.join(',') || '-'} rowsNotCounted=${i.effect.rows}`,
    );
  });
  for (const id of ids) {
    const d = docs.get(id)!;
    L.push('');
    L.push(`== File ${no.get(id)} ==`);
    L.push(
      `${d.parserId} docType=${d.docType} parse=${d.parseStatus} status=${d.status} role=${d.role ?? '-'} pages=${d.pageCount} classifier=${d.classifierVersion ?? 0}`,
    );
    L.push(traceCode(d));
    if (d.trace) L.push(formatTrace(d.trace));
    else {
      L.push('(no full trace: read before traces existed; use "Read again" and send a new report)');
      for (const i of d.validation.issues) L.push(`issue ${i.rule} ${i.level}: ${cleanMessage(i.message)}`);
    }
  }
  return L.join('\n');
}

/**
 * A mailto: link to the maintainer. A long report is cut to what mail clients accept, on a line boundary (a cut in the
 * middle of a character makes encodeURIComponent throw); the caller copies the whole report to the clipboard.
 */
export function reportMailto(report: string, subject: string): { href: string; truncated: boolean } {
  const base = `mailto:${REPORT_TO}?subject=${encodeURIComponent(subject)}&body=`;
  const note = '\n[cut: paste the full report from the clipboard]';
  const noteLen = encodeURIComponent(note).length;
  const kept: { line: string; cost: number }[] = [];
  let used = base.length;
  let truncated = false;
  for (const [n, line] of report.split('\n').entries()) {
    const cost = encodeURIComponent(n === 0 ? line : `\n${line}`).length;
    if (used + cost > MAILTO_LIMIT) {
      truncated = true;
      break;
    }
    kept.push({ line, cost });
    used += cost;
  }
  // Make room for the note that says the rest is on the clipboard.
  while (truncated && kept.length > 1 && used + noteLen > MAILTO_LIMIT) used -= kept.pop()!.cost;
  const body = kept.map((k) => k.line).join('\n') + (truncated ? note : '');
  return { href: base + encodeURIComponent(body), truncated };
}
