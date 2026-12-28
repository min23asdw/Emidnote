import Decimal from 'decimal.js';
import type { TFunction } from 'i18next';
import type { Content, TableCell } from 'pdfmake/interfaces';
import { thb, usd, yearLabel } from '@/features/tax/fmt';
import type { TaxPack } from './types';
import { COLORS, CONTENT_WIDTH, amountList, cell, heading, note, num, para, shortDate, table, th } from './pdfParts';
import { sankeyLayout, type Box } from './sankey';

/** Sections 3–11 of the tax pack (spec §7.6). Each returns pdfmake content; tables repeat their header row. */

const EMPTY = 'tax.pack.empty';
const poolYear = (y: number | null): string => (y === null ? '' : ` ${yearLabel(y, 'th')}`);

// ---- 3. money flow ----------------------------------------------------------------------------------------------

const SANKEY_H = 200;
const SOURCE_FILL = ['#0F766E', '#0E7490', '#7C3AED', '#B45309', '#64748B'];
const USE_FILL = ['#2563EB', '#DC2626', '#9333EA', '#64748B'];

/**
 * A node's label beside the diagram. `relativePosition` is measured from the cursor below the canvas; a fixed-width
 * column is needed because a bare stack ignores `width` there and would align against the whole page.
 */
const LABEL_H = 22; // name + amount, 8 pt
const LABEL_OVERFLOW = 8; // how far below the canvas the last label may reach

/**
 * Top of each label in a column. A label sits beside its node, but small flows (dividends, interest) are a few points
 * apart and their two-line labels would print over each other, so the tops are pushed apart to LABEL_H, from the top
 * down and then, if the last one runs off the end, back up.
 */
export function labelTops(boxes: readonly Box[]): number[] {
  const tops = boxes.map((b) => b.y + b.h / 2 - LABEL_H / 2);
  for (let i = 0; i < tops.length; i++) {
    tops[i] = Math.max(tops[i]!, i === 0 ? 0 : tops[i - 1]! + LABEL_H);
  }
  const limit = SANKEY_H + LABEL_OVERFLOW - LABEL_H;
  for (let i = tops.length - 1; i >= 0; i--) {
    tops[i] = Math.min(tops[i]!, i === tops.length - 1 ? limit : tops[i + 1]! - LABEL_H);
  }
  return tops;
}

function boxLabel(b: Box, side: 'L' | 'R', amount: string, top: number): Content {
  const x = side === 'L' ? 0 : b.x + b.w + 4;
  const width = side === 'L' ? b.x - 4 : CONTENT_WIDTH - x;
  return {
    relativePosition: { x, y: top - SANKEY_H },
    columns: [
      {
        width,
        alignment: side === 'L' ? 'right' : 'left',
        stack: [
          { text: th(b.label), fontSize: 8, bold: true },
          { text: amount, fontSize: 8, color: COLORS.muted },
        ],
      },
    ],
  } as Content;
}

export function flowSection(pack: TaxPack, t: TFunction): Content[] {
  const label = (k: string) => t(`tax.pack.flow.${k}`);
  const sources = pack.flow.sources.map((s) => ({ key: s.key, label: label(s.key), value: Number(s.usd) }));
  const uses = pack.flow.uses.map((s) => ({ key: s.key, label: label(s.key), value: Number(s.usd) }));
  const geo = sankeyLayout(sources, uses, label('account'), {
    width: CONTENT_WIDTH,
    height: SANKEY_H,
    columns: [160, CONTENT_WIDTH / 2 - 6, CONTENT_WIDTH - 172],
    nodeWidth: 12,
    gap: 10,
  });
  const amount = (side: 'L' | 'R', key: string) =>
    usd((side === 'L' ? pack.flow.sources : pack.flow.uses).find((x) => x.key === key)?.usd);
  const diagram: Content[] = geo
    ? [
        {
          canvas: [
            // Pins the canvas to SANKEY_H, the height the label offsets are measured from.
            { type: 'line' as const, x1: 0, y1: 0, x2: 0, y2: SANKEY_H, lineWidth: 0.01, lineColor: '#FFFFFF' },
            ...geo.bands.map((b, i) => ({
              type: 'polyline' as const,
              points: b.points,
              closePath: true,
              color: b.side === 'L' ? SOURCE_FILL[i % SOURCE_FILL.length] : USE_FILL[i % USE_FILL.length],
              fillOpacity: 0.25,
              lineWidth: 0,
            })),
            ...[...geo.left, geo.middle, ...geo.right].map((b, i) => ({
              type: 'rect' as const,
              x: b.x,
              y: b.y,
              w: b.w,
              h: b.h,
              color:
                b === geo.middle
                  ? COLORS.primary
                  : i < geo.left.length
                    ? SOURCE_FILL[i]
                    : USE_FILL[i - geo.left.length - 1],
              lineWidth: 0,
            })),
          ],
          margin: [0, 4, 0, 0],
        } as Content,
        ...labelTops(geo.left).map((top, i) => boxLabel(geo.left[i]!, 'L', amount('L', geo.left[i]!.key), top)),
        ...labelTops(geo.right).map((top, i) => boxLabel(geo.right[i]!, 'R', amount('R', geo.right[i]!.key), top)),
        {
          relativePosition: { x: geo.middle.x - 60, y: geo.middle.y + geo.middle.h + 2 - SANKEY_H },
          columns: [
            { width: 120 + geo.middle.w, text: th(geo.middle.label), alignment: 'center', fontSize: 8, bold: true },
          ],
        } as Content,
        { text: '', margin: [0, 0, 0, 16] },
      ]
    : [para(t(EMPTY), { italics: true, color: COLORS.muted })];
  const flowRows = [
    ...pack.flow.sources.map((s) => ({ label: `${t('tax.pack.flow.in')}: ${label(s.key)}`, value: usd(s.usd) })),
    ...pack.flow.uses.map((s) => ({ label: `${t('tax.pack.flow.out')}: ${label(s.key)}`, value: usd(s.usd) })),
  ];
  const split = pack.flow.remittedSplit.map((s) => ({
    label: t(`tax.pack.split.${s.key}`),
    value: thb(s.thb),
  }));
  return [
    heading(`3. ${t('tax.pack.s3')}`),
    para(t('tax.pack.flow.note'), { fontSize: 9 }),
    ...diagram,
    amountList(flowRows, [t('tax.calc.item'), t('tax.pack.col.usd')]),
    { text: th(t('tax.pack.flow.split')), style: 'h3', margin: [0, 2, 0, 2] },
    amountList(split, [t('tax.calc.item'), t('tax.report.amount')]),
  ];
}

// ---- 4. cash flows ----------------------------------------------------------------------------------------------

export function cashFlowSection(pack: TaxPack, t: TFunction): Content[] {
  const c = (k: string) => t(`tax.pack.col.${k}`);
  return [
    heading(`4. ${t('tax.pack.s4')}`),
    para(t('tax.pack.s4note'), { fontSize: 9 }),
    table(
      [
        { head: c('date'), width: 50 },
        { head: c('kind'), width: '*' },
        { head: c('usd'), width: 66, align: 'right' },
        { head: c('thb'), width: 72, align: 'right' },
        { head: c('fx'), width: 42, align: 'right' },
        { head: c('ref'), width: 110 },
      ],
      pack.cashFlows.map((r) => [
        cell(shortDate(r.date)),
        cell(
          `${t(`tax.kind.${r.kind}`)}${r.remittance ? ` · ${c('toThailand')}` : ''}${r.estimated ? ` · ${c('estimated')}` : ''}`,
        ),
        cell(num(r.usd), 'right'),
        cell(num(r.thb), 'right'),
        cell(num(r.fx, 4), 'right'),
        cell(r.ref),
      ]),
      t(EMPTY),
    ),
  ];
}

// ---- 5. allocation ----------------------------------------------------------------------------------------------

export function allocationSection(pack: TaxPack, t: TFunction): Content[] {
  const c = (k: string) => t(`tax.pack.col.${k}`);
  const status = (r: TaxPack['allocations'][number]) =>
    r.kind === 'SHORTFALL' ? c('shortfall') : r.taxable ? c('taxable') : r.exempt ? t(`tax.exempt.${r.exempt}`) : '';
  return [
    heading(`5. ${t('tax.pack.s5')}`),
    para(t('tax.pack.s5note'), { fontSize: 9 }),
    table(
      [
        { head: c('date'), width: 50 },
        { head: c('outflow'), width: 62 },
        { head: c('amountUSD'), width: 58, align: 'right' },
        { head: c('fx'), width: 62, align: 'right' },
        { head: c('pool'), width: 60 },
        { head: c('usd'), width: 56, align: 'right' },
        { head: c('thb'), width: 66, align: 'right' },
        { head: c('status'), width: '*' },
      ],
      pack.allocations.map((r) => [
        cell(shortDate(r.date)),
        cell(r.remittance ? c('toThailand') : c('notToThailand')),
        cell(num(r.amountUSD), 'right'),
        cell(`${num(r.fx, 4)} ${t(`tax.fxSource.${r.fxSource}`)}`, 'left', { alignment: 'right' }),
        cell(r.kind === 'SHORTFALL' ? c('shortfall') : `${t(`tax.pool.${r.kind}`)}${poolYear(r.sourceYear)}`),
        cell(num(r.usd), 'right'),
        cell(num(r.thb), 'right'),
        cell(status(r), 'left', r.taxable ? { bold: true } : r.kind === 'SHORTFALL' ? { color: COLORS.danger } : {}),
      ]),
      t(EMPTY),
    ),
  ];
}

// ---- 6. per-sale gains ------------------------------------------------------------------------------------------

export function salesSection(pack: TaxPack, t: TFunction): Content[] {
  const c = (k: string) => t(`tax.pack.col.${k}`);
  const lots = (r: TaxPack['sales'][number]): TableCell => ({
    stack: [
      ...r.parts.map((p) => ({
        text: th(
          `${p.buyDate ? shortDate(p.buyDate) : t('tax.sales.average')} · ${num(p.units, 4)} · ${p.buyInvoice ?? '–'}`,
        ),
      })),
      ...(r.unmatchedUnits
        ? [{ text: th(t('tax.sales.unmatched', { units: r.unmatchedUnits })), color: COLORS.danger }]
        : []),
    ],
    fontSize: 6.5,
  });
  return [
    heading(`6. ${t('tax.pack.s6')}`),
    para(t('tax.pack.s6note'), { fontSize: 9 }),
    table(
      [
        { head: c('date'), width: 46 },
        { head: c('symbol'), width: 40 },
        { head: c('units'), width: 40, align: 'right' },
        { head: c('sellUSD'), width: 50, align: 'right' },
        { head: c('costUSD'), width: 50, align: 'right' },
        { head: c('gainUSD'), width: 48, align: 'right' },
        { head: c('gainTHB'), width: 58, align: 'right' },
        { head: c('lots'), width: '*' },
      ],
      pack.sales.map((r) => [
        { stack: [{ text: shortDate(r.sellDate) }, { text: r.sellInvoice ?? '', fontSize: 6, color: COLORS.muted }] },
        cell(r.symbol),
        cell(num(r.units, 4), 'right'),
        cell(num(r.proceedsUSD), 'right'),
        cell(num(r.costUSD), 'right'),
        cell(num(r.gainUSD), 'right'),
        cell(num(r.gainTHB), 'right'),
        lots(r),
      ]),
      t(EMPTY),
      7,
    ),
  ];
}

// ---- 7. dividends and the credit --------------------------------------------------------------------------------

export function dividendSection(pack: TaxPack, t: TFunction): Content[] {
  const c = (k: string) => t(`tax.pack.col.${k}`);
  const f = pack.ftc;
  return [
    heading(`7. ${t('tax.pack.s7')}`),
    table(
      [
        { head: c('date'), width: 50 },
        { head: c('symbol'), width: '*' },
        { head: c('gross'), width: 66, align: 'right' },
        { head: c('wht'), width: 60, align: 'right' },
        { head: c('net'), width: 66, align: 'right' },
        { head: c('rate'), width: 40, align: 'right' },
        { head: c('origin'), width: 100 },
      ],
      pack.dividends.map((r) => [
        cell(shortDate(r.payDate)),
        cell(r.symbol || '–'),
        cell(num(r.grossUSD), 'right'),
        cell(num(r.whtUSD), 'right'),
        cell(num(r.netUSD), 'right'),
        cell(`${num(new Decimal(r.whtRate).mul(100).toString(), 1)}%`, 'right'),
        cell(r.estimated ? c('estimated') : c('entered')),
      ]),
      t(EMPTY),
    ),
    { text: th(t('tax.pack.ftc.title')), style: 'h3', margin: [0, 2, 0, 2] },
    amountList(
      [
        { label: t('tax.pack.ftc.foreignIncome'), value: thb(f.foreignIncomeTHB) },
        { label: t('tax.pack.ftc.assessable'), value: thb(f.assessableTHB) },
        { label: t('tax.pack.ftc.thaiTax'), value: thb(f.thaiTaxTHB) },
        { label: t('tax.pack.ftc.limit'), value: thb(f.limitTHB) },
        { label: t('tax.pack.ftc.usTax'), value: thb(f.usTaxTHB) },
        { label: t('tax.pack.ftc.credit'), value: thb(f.creditTHB), bold: true },
        { label: t('tax.pack.ftc.excess'), value: thb(f.excessTHB) },
      ],
      [t('tax.calc.item'), t('tax.report.amount')],
    ),
    para(t('tax.pack.ftc.formula'), { fontSize: 9, color: COLORS.muted }),
  ];
}

// ---- 8. every trade of the year ---------------------------------------------------------------------------------

export function transactionSection(pack: TaxPack, t: TFunction): Content[] {
  const c = (k: string) => t(`tax.pack.col.${k}`);
  return [
    heading(`8. ${t('tax.pack.s8')}`),
    table(
      [
        { head: c('date'), width: 44 },
        { head: c('type'), width: 26 },
        { head: c('symbol'), width: 46 },
        { head: c('units'), width: 46, align: 'right' },
        { head: c('price'), width: 46, align: 'right' },
        { head: c('totalUSD'), width: 54, align: 'right' },
        { head: c('totalTHB'), width: 60, align: 'right' },
        { head: c('fx'), width: 34, align: 'right' },
        { head: c('invoiceOrder'), width: '*' },
      ],
      pack.transactions.map((r) => [
        cell(shortDate(r.tradeDate)),
        cell(r.type),
        cell(r.symbol),
        cell(num(r.units, 4), 'right'),
        cell(num(r.unitPrice, 4), 'right'),
        cell(num(r.totalUSD), 'right'),
        cell(num(r.totalTHB), 'right'),
        cell(num(r.fx, 4), 'right'),
        { stack: [{ text: r.invoice || '–' }, { text: r.orderId, color: COLORS.muted }], fontSize: 6.5 },
      ]),
      t(EMPTY),
      7,
    ),
  ];
}

// ---- 8b. Thai-market trades (record only) --------------------------------------------------------------------

export function thaiTradeSection(pack: TaxPack, t: TFunction): Content[] {
  if (pack.thaiTrades.length === 0) return [];
  const c = (k: string) => t(`tax.pack.col.${k}`);
  return [
    heading(t('tax.pack.s8b')),
    para(t('tax.pack.s8bnote'), { fontSize: 9 }),
    table(
      [
        { head: c('date'), width: 44 },
        { head: c('type'), width: 26 },
        { head: c('instrument'), width: 50 },
        { head: c('symbol'), width: '*' },
        { head: c('units'), width: 54, align: 'right' },
        { head: c('price'), width: 46, align: 'right' },
        { head: c('feeTHB'), width: 44, align: 'right' },
        { head: c('totalTHB'), width: 60, align: 'right' },
      ],
      pack.thaiTrades.map((r) => [
        cell(shortDate(r.tradeDate)),
        cell(r.type),
        cell(t(`tax.pack.instrument.${r.instrument}`)),
        cell(r.symbol),
        cell(num(r.units, 4), 'right'),
        cell(num(r.unitPrice, 4), 'right'),
        cell(num(r.feeTHB), 'right'),
        cell(num(r.totalTHB), 'right'),
      ]),
      t(EMPTY),
      7,
    ),
  ];
}

// ---- 9. exchange rates ------------------------------------------------------------------------------------------

export function fxSection(pack: TaxPack, t: TFunction): Content[] {
  const c = (k: string) => t(`tax.pack.col.${k}`);
  return [
    heading(`9. ${t('tax.pack.s9')}`),
    para(t('tax.pack.s9note'), { fontSize: 9 }),
    table(
      [
        { head: c('date'), width: 60 },
        { head: c('rate'), width: 70, align: 'right' },
        { head: c('fxSource'), width: '*' },
        { head: c('usedFor'), width: 140 },
      ],
      pack.fx.map((r) => [
        cell(shortDate(r.date)),
        cell(num(r.rate, 4), 'right'),
        cell(t(`tax.pack.fxSourceLong.${r.source}`)),
        cell(t(`tax.pack.usedFor.${r.usedFor}`)),
      ]),
      t(EMPTY),
      8.5,
    ),
  ];
}

// ---- 10. ภ.ง.ด.90 --------------------------------------------------------------------------------------------------

export function pnd90Section(pack: TaxPack, t: TFunction): Content[] {
  return [
    heading(`10. ${t('tax.pack.s10')}`),
    amountList(
      pack.pnd90.map((l) => ({
        label: l.key === 'gain' ? t('tax.report.gain', { section: pack.basis.gainSection }) : t(`tax.report.${l.key}`),
        value: thb(l.amount),
        bold: l.key === 'payable',
      })),
      [t('tax.calc.item'), t('tax.report.amount')],
    ),
    note(t('tax.report.form')),
    para(t('tax.pack.s10note'), { fontSize: 9 }),
  ];
}

// ---- 11. appendix -----------------------------------------------------------------------------------------------

export function appendixSection(pack: TaxPack, t: TFunction): Content[] {
  const c = (k: string) => t(`tax.pack.col.${k}`);
  const methods = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6'] as const;
  return [
    heading(`11. ${t('tax.pack.s11')}`),
    { text: th(t('tax.pack.docsTitle')), style: 'h3', margin: [0, 2, 0, 2] },
    table(
      [
        { head: c('file'), width: '*' },
        { head: c('docType'), width: 90 },
        { head: c('invoice'), width: 90 },
        { head: c('date'), width: 50 },
      ],
      pack.documents.map((d) => [
        {
          stack: [{ text: th(d.fileName) }, { text: `SHA-256 ${d.sha256}`, fontSize: 5.5, color: COLORS.muted }],
        },
        cell(t(`tax.pack.docType.${d.docType}`, { defaultValue: d.docType })),
        cell(d.invoice || '–'),
        cell(shortDate(d.date)),
      ]),
      t(EMPTY),
      7,
    ),
    { text: th(t('tax.pack.methodTitle')), style: 'h3', margin: [0, 6, 0, 2] },
    { ul: methods.map((m) => ({ text: th(t(`tax.pack.method.${m}`)) })), fontSize: 9, margin: [0, 0, 0, 8] },
    note(t('tax.disclaimer'), 'warn'),
  ];
}
