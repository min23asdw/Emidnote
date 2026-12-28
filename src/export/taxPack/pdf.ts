import type { TFunction } from 'i18next';
import type { Content, TDocumentDefinitions } from 'pdfmake/interfaces';
import { thb, yearLabel } from '@/features/tax/fmt';
import { formatDateTime } from '@/lib/formatDate';
import type { TaxPack } from './types';
import { COLORS, PAGE_MARGINS, amountList, heading, note, para, th } from './pdfParts';
import {
  allocationSection,
  appendixSection,
  cashFlowSection,
  dividendSection,
  flowSection,
  fxSection,
  pnd90Section,
  salesSection,
  thaiTradeSection,
  transactionSection,
} from './pdfSections';

/**
 * The Financial Structure Report (spec §7.6) as a pdfmake document: A4, Sarabun, Thai word breaks, the header row
 * of every table repeated on each page, and the disclaimer on every page (spec §7.9). Pure: rendering is separate.
 */

export const FONT = 'Sarabun';

function cover(pack: TaxPack, t: TFunction): Content[] {
  const year = yearLabel(pack.meta.year, 'th');
  const rows: [string, string][] = [
    [t('tax.pack.taxpayer'), pack.meta.taxpayerName?.trim() || t('tax.pack.taxpayerBlank')],
    [t('tax.pack.taxYear'), year],
    [t('tax.pack.createdAt'), formatDateTime(pack.meta.createdAt, 'th')],
  ];
  return [
    { text: th(t('tax.pack.title')), style: 'title', margin: [0, 80, 0, 6] },
    { text: th(t('tax.pack.subtitle', { year })), style: 'subtitle', margin: [0, 0, 0, 30] },
    {
      table: { widths: [120, '*'], body: rows.map(([k, v]) => [{ text: th(k), bold: true }, { text: th(v) }]) },
      layout: 'noBorders',
      fontSize: 12,
      margin: [0, 0, 0, 24],
    },
    para(t('tax.pack.source'), { fontSize: 11 }),
    para(t('tax.pack.app'), { fontSize: 9, color: COLORS.muted }),
    ...pack.warnings.map((w) => note(t(`tax.pack.warn.${w}`), 'warn')),
    { text: '', pageBreak: 'after' },
  ];
}

function summary(pack: TaxPack, t: TFunction): Content[] {
  const line = (k: string) => pack.pnd90.find((l) => l.key === k)?.amount ?? '0';
  const rows = [
    { label: t('tax.report.remitted'), value: thb(line('remitted')), bold: true },
    { label: t('tax.report.principal'), value: thb(line('principal')) },
    { label: t('tax.report.pre2024'), value: thb(line('pre2024')) },
    { label: t('tax.report.other'), value: thb(line('other')) },
    { label: t('tax.report.gain', { section: pack.basis.gainSection }), value: thb(line('gain')) },
    { label: t('tax.report.dividend'), value: thb(line('dividend')) },
    { label: t('tax.report.interest'), value: thb(line('interest')) },
    { label: t('tax.report.exempt'), value: thb(line('exempt')) },
    { label: t('tax.report.net'), value: thb(line('net')) },
    { label: t('tax.report.tax'), value: thb(line('tax')) },
    { label: t('tax.report.credit'), value: thb(line('credit')) },
    { label: t('tax.report.whtPaid'), value: thb(line('whtPaid')) },
    { label: t('tax.report.payable'), value: thb(line('payable')), bold: true },
  ];
  const b = pack.basis;
  return [
    heading(`2. ${t('tax.pack.s2')}`),
    amountList(rows, [t('tax.calc.item'), t('tax.report.amount')]),
    para(
      t('tax.report.basis', {
        cost: t(`tax.settings.${b.costMethod === 'AVERAGE' ? 'average' : 'fifo'}`),
        policy: t(`tax.policy.${b.policy}`),
      }),
    ),
    para(t(`tax.policyInfo.${b.policy}`), { color: COLORS.muted, fontSize: 9 }),
    para(t(b.lossNetting ? 'tax.pack.nettingOn' : 'tax.pack.nettingOff'), { fontSize: 9 }),
    para(t(b.principalSource === 'ESTIMATE' ? 'tax.pack.principalEstimate' : 'tax.pack.principalRecorded'), {
      fontSize: 9,
    }),
  ];
}

export function taxPackDocument(pack: TaxPack, t: TFunction): TDocumentDefinitions {
  const year = yearLabel(pack.meta.year, 'th');
  const draft = pack.warnings.includes('DRAFT');
  return {
    pageSize: 'A4',
    pageMargins: PAGE_MARGINS,
    info: { title: `EmidNote_TaxPack_${year}`, creator: 'EmidNote', producer: 'EmidNote' },
    defaultStyle: { font: FONT, fontSize: 10, lineHeight: 1.15 },
    styles: {
      title: { fontSize: 22, bold: true, color: COLORS.primary },
      subtitle: { fontSize: 14 },
      h2: { fontSize: 14, bold: true, color: COLORS.primary },
      h3: { fontSize: 11, bold: true },
    },
    // The draft-rule warning on every page, cover included, while the simulation is on (spec §7.1).
    header: (page): Content | null => {
      if (page === 1 && !draft) return null;
      const stack: Content[] = [
        { text: th(t('tax.pack.header', { year })), fontSize: 8, color: COLORS.muted, alignment: 'right' },
      ];
      if (draft)
        stack.push({
          text: th(t('tax.draft.banner')),
          fontSize: 8,
          bold: true,
          color: COLORS.warn,
          margin: [0, 2, 0, 0],
        });
      return { margin: [PAGE_MARGINS[0], 18, PAGE_MARGINS[2], 0], stack };
    },
    // The disclaimer on every page (spec §7.9), with the page number.
    footer: (page, pages) => ({
      margin: [PAGE_MARGINS[0], 8, PAGE_MARGINS[2], 0],
      columns: [
        { text: th(t('tax.disclaimer')), fontSize: 6.5, color: COLORS.muted, width: '*' },
        {
          text: t('tax.pack.page', { page, pages }),
          fontSize: 8,
          color: COLORS.muted,
          alignment: 'right',
          width: 70,
        },
      ],
    }),
    content: [
      ...cover(pack, t),
      ...summary(pack, t),
      ...flowSection(pack, t),
      ...cashFlowSection(pack, t),
      ...allocationSection(pack, t),
      ...salesSection(pack, t),
      ...dividendSection(pack, t),
      ...transactionSection(pack, t),
      ...thaiTradeSection(pack, t),
      ...fxSection(pack, t),
      ...pnd90Section(pack, t),
      ...appendixSection(pack, t),
    ],
  };
}
