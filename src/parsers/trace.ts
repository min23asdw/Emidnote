import type { ParseTrace, RawItem, RawPage, Shape, ValidationIssue } from '@/domain/types';
import { CLASSIFIER_VERSION } from './versions';
import { labelWindow, findLabel } from './geometry';
import { HEADER_FIELDS } from './dime/header';
import { detectTable, rowWindows } from './dime/table';
import { isAmount } from './numbers';
import type { DocParser, ParseResult } from './types';

const round = (n: number): number => Math.round(n);

/** Text without its content: digits 9, capitals A, lower case a, Thai ก. Punctuation and spaces stay; long text is cut. */
export function shape(s: string): Shape {
  const out = s
    .replace(/\d/g, '9')
    .replace(/[A-Z]/g, 'A')
    .replace(/[a-z]/g, 'a')
    .replace(/[\u0E00-\u0E7F]/g, 'ก');
  return out.length > 28 ? `${out.slice(0, 28)}…` : out;
}

/** An issue message with the order ids and quoted text that some rules print taken out. */
export function cleanMessage(m: string): string {
  return m.replace(/"[^"]*"/g, '"…"').replace(/\d{4,}/g, (d) => '9'.repeat(d.length));
}

function labelEntry(
  group: 'header' | 'summary',
  name: string,
  page: RawPage | undefined,
  match: (i: RawItem) => boolean,
  accept: (s: string) => boolean,
  opts: { minX?: number } = {},
): ParseTrace['labels'][number] {
  const hits = page?.items.filter(match).length ?? 0;
  const lbl = page?.items.find(match);
  if (!page || !lbl) return { group, name, hits, window: [], near: [], found: false };
  const win = labelWindow(page, lbl, opts);
  const near = page.items
    .filter((i) => i !== lbl && Math.abs(i.y - lbl.y) <= 14 && Math.abs(i.x - lbl.x) <= 220)
    .sort((a, b) => Math.hypot(a.x - lbl.x, a.y - lbl.y) - Math.hypot(b.x - lbl.x, b.y - lbl.y))
    .slice(0, 5)
    .map((i) => ({ dx: round(i.x - lbl.x), dy: round(i.y - lbl.y), s: shape(i.str) }));
  return {
    group,
    name,
    hits,
    at: [round(lbl.x), round(lbl.y)],
    window: win.slice(0, 6).map((i) => ({ s: shape(i.str), ok: accept(i.str) })),
    near,
    found: win.some((i) => accept(i.str)),
  };
}

const FILLED: readonly [string, (r: ParseResult['rows'][number]) => unknown][] = [
  ['symbol', (r) => r.symbol],
  ['units', (r) => r.units],
  ['unitPrice', (r) => r.unitPrice],
  ['gross', (r) => r.gross.ccy],
  ['fee', (r) => r.feeInclVat.ccy],
  ['total', (r) => r.total.ccy],
  ['tradeDate', (r) => r.tradeDate],
  ['settlement', (r) => r.settlementDate],
];

/** Build the trace while the pages are in hand. Pure; holds no text from the file, only shapes (see ParseTrace). */
export function buildParseTrace(
  pages: readonly RawPage[],
  scores: readonly { parser: DocParser; score: number }[],
  threshold: number,
  chosen: DocParser | undefined,
  result?: ParseResult,
  issues: readonly ValidationIssue[] = [],
): ParseTrace {
  const probe = chosen?.probe;
  const labels: ParseTrace['labels'] = [];
  if (probe?.header) {
    for (const f of HEADER_FIELDS) {
      const page = pages[0];
      labels.push(labelEntry('header', f.name, page, (i) => i.str === f.label, f.accept));
    }
  }
  if (probe?.summary) {
    const { labels: defs, labelMinX, valueMinX } = probe.summary;
    const page = [...pages].reverse().find((p) => findLabel(p, defs[0]![1], labelMinX));
    for (const [key, re] of defs) {
      labels.push(
        labelEntry('summary', key, page, (i) => i.x >= labelMinX && re.test(i.str), isAmount, {
          minX: valueMinX,
        }),
      );
    }
  }
  const tables: ParseTrace['tables'] = [];
  if (probe?.table) {
    const t = probe.table;
    for (const page of pages) {
      const layout = detectTable(page, t.columns, t.extraHeaderLines);
      const headers: Record<string, boolean> = {};
      for (const c of t.columns) headers[c.key] = page.items.some((i) => i.str === c.header);
      tables.push({
        page: page.page,
        headers,
        ...(layout
          ? {
              bands: Object.fromEntries(
                layout.bands.map((b) => [b.key, [round(b.xStart), round(b.xEnd)] as [number, number]]),
              ),
            }
          : {}),
        anchors: layout ? rowWindows(page, layout, t.anchorKey, t.anchorRe).length : 0,
        rows: result?.rowsPerPage?.[page.page] ?? 0,
      });
    }
  }
  const rows = (result?.rows ?? []).map((r, idx) => ({
    type: r.type,
    missing: FILLED.filter(([, get]) => !get(r)).map(([name]) => name),
    issues: issues.filter((i) => i.rowIdx === idx).map((i) => i.rule),
  }));
  return {
    v: 1,
    classifier: CLASSIFIER_VERSION,
    scores: Object.fromEntries(
      scores.map((s) => [`${s.parser.id}@${s.parser.version}`, Math.round(s.score * 100) / 100]),
    ),
    threshold,
    chosen: chosen ? `${chosen.id}@${chosen.version}` : null,
    pages: pages.map((p) => ({
      page: p.page,
      items: p.items.length,
      ...(p.width ? { w: round(p.width) } : {}),
      ...(p.height ? { h: round(p.height) } : {}),
    })),
    labels,
    tables,
    rows,
    issues: issues.map((i) => ({
      rule: i.rule,
      level: i.level,
      ...(i.rowIdx !== undefined ? { row: i.rowIdx } : {}),
      message: cleanMessage(i.message),
    })),
  };
}

/** The trace as plain text, to read in Review or copy into a report. */
export function formatTrace(t: ParseTrace): string {
  const L: string[] = [];
  L.push(`classifier=${t.classifier} chosen=${t.chosen ?? 'none'} threshold=${t.threshold}`);
  L.push(
    `scores: ${Object.entries(t.scores)
      .map(([k, v]) => `${k}=${v}`)
      .join(' ')}`,
  );
  for (const p of t.pages) L.push(`page ${p.page}: ${p.items} items${p.w ? ` ${p.w}x${p.h}` : ''}`);
  for (const l of t.labels) {
    L.push(
      `${l.group} ${l.name}: ${l.found ? 'FOUND' : 'MISSING'} labelHits=${l.hits}${l.at ? ` at(${l.at.join(',')})` : ''}`,
    );
    if (!l.found && l.at) {
      L.push(`  window: ${l.window.length ? l.window.map((w) => `${w.s}${w.ok ? '✓' : '✗'}`).join(' | ') : '(empty)'}`);
      L.push(`  near: ${l.near.map((n) => `[${n.dx},${n.dy}] ${n.s}`).join(' | ') || '(nothing)'}`);
    }
  }
  for (const tb of t.tables) {
    const miss = Object.entries(tb.headers)
      .filter(([, ok]) => !ok)
      .map(([k]) => k);
    L.push(
      `table p${tb.page}: ${miss.length ? `missing headers ${miss.join(',')}` : 'headers ok'} anchors=${tb.anchors} rows=${tb.rows}`,
    );
  }
  t.rows.forEach((r, i) =>
    L.push(
      `row ${i + 1}: ${r.type} ${r.missing.length ? `missing=${r.missing.join(',')}` : 'all fields read'}${r.issues.length ? ` issues=${r.issues.join(',')}` : ''}`,
    ),
  );
  for (const i of t.issues)
    L.push(`issue ${i.rule} ${i.level}${i.row !== undefined ? ` row${i.row + 1}` : ''}: ${i.message}`);
  return L.join('\n');
}
