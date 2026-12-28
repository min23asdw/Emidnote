import ExcelJS from 'exceljs';
import type { TFunction } from 'i18next';
import { yearLabel } from '@/features/tax/fmt';
import { excelDate, num, numFmt, styleHeader, workbookBuffer } from '../xlsxStyle';
import type { TaxPack } from './types';

/**
 * The tax pack as one workbook (spec §7.6 "Excel (ข้อมูลเดียวกัน)", §7.7 sheet names): the same rows as the PDF, as
 * real numbers and dates, each sheet with the shared header style. Exact decimal strings of the tax figures go to
 * `Raw` (spec §7.7).
 */

type Value = ExcelJS.CellValue;
interface Col<T> {
  header: string;
  width: number;
  /** Decimal places for numbers; 'date' for dates; absent for text. */
  fmt?: number | 'date';
  value(row: T): Value;
}

function addSheet<T>(
  wb: ExcelJS.Workbook,
  name: string,
  cols: readonly Col<T>[],
  rows: readonly T[],
): ExcelJS.Worksheet {
  const ws = wb.addWorksheet(name);
  ws.columns = cols.map((c, i) => ({
    header: c.header,
    key: String(i),
    width: c.width,
    style: c.fmt === 'date' ? { numFmt: 'dd/mm/yyyy' } : c.fmt !== undefined ? { numFmt: numFmt(c.fmt) } : {},
  }));
  for (const r of rows) ws.addRow(cols.map((c) => c.value(r)));
  styleHeader(ws, cols.length);
  return ws;
}

const date = (iso: string | null): Value => (iso ? excelDate(iso) : null);

function addTax(wb: ExcelJS.Workbook, pack: TaxPack, t: TFunction): void {
  const item = t('tax.pack.sheet.item');
  const amount = t('tax.report.amount');
  const label = (k: string) =>
    k === 'gain' ? t('tax.report.gain', { section: pack.basis.gainSection }) : t(`tax.report.${k}`);
  const f = pack.ftc;
  const rows: [string, Value][] = [
    ...pack.pnd90.map((l): [string, Value] => [label(l.key), num(l.amount)]),
    ['', null],
    [t('tax.pack.ftc.foreignIncome'), num(f.foreignIncomeTHB)],
    [t('tax.pack.ftc.assessable'), num(f.assessableTHB)],
    [t('tax.pack.ftc.thaiTax'), num(f.thaiTaxTHB)],
    [t('tax.pack.ftc.limit'), num(f.limitTHB)],
    [t('tax.pack.ftc.usTax'), num(f.usTaxTHB)],
    [t('tax.pack.ftc.credit'), num(f.creditTHB)],
    [t('tax.pack.ftc.excess'), num(f.excessTHB)],
  ];
  const ws = addSheet(
    wb,
    `Tax_${yearLabel(pack.meta.year, 'th')}`,
    [
      { header: item, width: 52, value: (r: [string, Value]) => r[0] },
      { header: amount, width: 20, fmt: 2, value: (r: [string, Value]) => r[1] },
    ],
    rows,
  );
  ws.addRow([]);
  const b = pack.basis;
  for (const line of [
    t('tax.report.basis', {
      cost: t(`tax.settings.${b.costMethod === 'AVERAGE' ? 'average' : 'fifo'}`),
      policy: t(`tax.policy.${b.policy}`),
    }),
    t(b.lossNetting ? 'tax.pack.nettingOn' : 'tax.pack.nettingOff'),
    t(b.principalSource === 'ESTIMATE' ? 'tax.pack.principalEstimate' : 'tax.pack.principalRecorded'),
    ...pack.warnings.map((w) => t(`tax.pack.warn.${w}`)),
    t('tax.disclaimer'),
  ])
    ws.addRow([line]);
}

function addFlow(wb: ExcelJS.Workbook, pack: TaxPack, t: TFunction): void {
  const rows: [string, string, Value][] = [
    ...pack.flow.sources.map((s): [string, string, Value] => [
      t('tax.pack.flow.in'),
      t(`tax.pack.flow.${s.key}`),
      num(s.usd),
    ]),
    ...pack.flow.uses.map((s): [string, string, Value] => [
      t('tax.pack.flow.out'),
      t(`tax.pack.flow.${s.key}`),
      num(s.usd),
    ]),
  ];
  const ws = addSheet(
    wb,
    'Flow',
    [
      { header: t('tax.pack.col.kind'), width: 10, value: (r: (typeof rows)[number]) => r[0] },
      { header: t('tax.pack.sheet.item'), width: 36, value: (r: (typeof rows)[number]) => r[1] },
      { header: t('tax.pack.col.usd'), width: 18, fmt: 2, value: (r: (typeof rows)[number]) => r[2] },
    ],
    rows,
  );
  ws.addRow([]);
  ws.addRow([t('tax.pack.flow.split')]).font = { bold: true };
  for (const s of pack.flow.remittedSplit)
    ws.addRow(['', t(`tax.pack.split.${s.key}`), num(s.thb)]).getCell(3).numFmt = numFmt(2);
}

function addReadme(wb: ExcelJS.Workbook, pack: TaxPack, t: TFunction): void {
  const ws = wb.addWorksheet('README');
  ws.columns = [
    { header: 'EmidNote', key: 'a', width: 24 },
    { header: t('tax.pack.subtitle', { year: yearLabel(pack.meta.year, 'th') }), key: 'b', width: 110 },
  ];
  const lines: [string, string][] = [
    [t('tax.pack.taxpayer'), pack.meta.taxpayerName?.trim() || t('tax.pack.taxpayerBlank')],
    [t('tax.pack.createdAt'), pack.meta.createdAt],
    ['', t('tax.pack.source')],
    ...(['m1', 'm2', 'm3', 'm4', 'm5', 'm6'] as const).map((m, i): [string, string] => [
      i === 0 ? t('tax.pack.methodTitle') : '',
      t(`tax.pack.method.${m}`),
    ]),
    ['', t('tax.disclaimer')],
  ];
  for (const line of lines) ws.addRow(line).alignment = { wrapText: true, vertical: 'top' };
  styleHeader(ws, 2);
}

function addRaw(wb: ExcelJS.Workbook, pack: TaxPack): void {
  const ws = wb.addWorksheet('Raw');
  ws.columns = [
    { header: 'key', key: 'k', width: 24 },
    { header: 'value', key: 'v', width: 40, style: { numFmt: '@' } },
  ];
  for (const l of pack.pnd90) ws.addRow([`pnd90.${l.key}`, l.amount]);
  for (const [k, v] of Object.entries(pack.ftc)) ws.addRow([`ftc.${k}`, v]);
  styleHeader(ws, 2);
}

export async function buildTaxPackWorkbook(pack: TaxPack, t: TFunction): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'EmidNote';
  wb.created = new Date(pack.meta.createdAt);
  const c = (k: string) => t(`tax.pack.col.${k}`);
  addTax(wb, pack, t);
  addFlow(wb, pack, t);
  addSheet(
    wb,
    'CashFlows',
    [
      { header: c('date'), width: 12, fmt: 'date', value: (r) => date(r.date) },
      { header: c('kind'), width: 30, value: (r) => t(`tax.kind.${r.kind}`) },
      { header: c('usd'), width: 16, fmt: 2, value: (r) => num(r.usd) },
      { header: c('thb'), width: 16, fmt: 2, value: (r) => num(r.thb) },
      { header: c('fx'), width: 10, fmt: 4, value: (r) => num(r.fx) },
      { header: c('toThailand'), width: 10, value: (r) => (r.remittance ? '✓' : '') },
      { header: c('estimated'), width: 10, value: (r) => (r.estimated ? '✓' : '') },
      { header: c('ref'), width: 30, value: (r) => r.ref },
    ],
    pack.cashFlows,
  );
  addSheet(
    wb,
    'Remittance_Allocation',
    [
      { header: c('date'), width: 12, fmt: 'date', value: (r) => date(r.date) },
      { header: c('outflow'), width: 14, value: (r) => (r.remittance ? c('toThailand') : c('notToThailand')) },
      { header: c('amountUSD'), width: 14, fmt: 2, value: (r) => num(r.amountUSD) },
      { header: c('fx'), width: 10, fmt: 4, value: (r) => num(r.fx) },
      { header: c('fxSource'), width: 16, value: (r) => t(`tax.fxSource.${r.fxSource}`) },
      {
        header: c('pool'),
        width: 14,
        value: (r) => (r.kind === 'SHORTFALL' ? c('shortfall') : t(`tax.pool.${r.kind}`)),
      },
      { header: t('tax.year'), width: 8, value: (r) => (r.sourceYear === null ? '' : yearLabel(r.sourceYear, 'th')) },
      { header: c('usd'), width: 14, fmt: 2, value: (r) => num(r.usd) },
      { header: c('thb'), width: 16, fmt: 2, value: (r) => num(r.thb) },
      {
        header: c('status'),
        width: 26,
        value: (r) =>
          r.kind === 'SHORTFALL'
            ? c('shortfall')
            : r.taxable
              ? c('taxable')
              : r.exempt
                ? t(`tax.exempt.${r.exempt}`)
                : '',
      },
      { header: 'movementId', width: 20, value: (r) => r.movementId },
    ],
    pack.allocations,
  );
  addSheet(
    wb,
    'Sales',
    [
      { header: c('date'), width: 12, fmt: 'date', value: (r) => date(r.sellDate) },
      { header: c('symbol'), width: 16, value: (r) => r.symbol },
      { header: c('units'), width: 14, fmt: 7, value: (r) => num(r.units) },
      { header: c('sellUSD'), width: 14, fmt: 2, value: (r) => num(r.proceedsUSD) },
      { header: t('tax.sales.fxSell'), width: 10, fmt: 4, value: (r) => num(r.fxSell) },
      { header: c('costUSD'), width: 14, fmt: 2, value: (r) => num(r.costUSD) },
      { header: t('tax.sales.fxBuy'), width: 10, fmt: 4, value: (r) => num(r.fxBuy) },
      { header: c('gainUSD'), width: 14, fmt: 2, value: (r) => num(r.gainUSD) },
      { header: c('gainTHB'), width: 16, fmt: 2, value: (r) => num(r.gainTHB) },
      { header: t('tax.sales.sellInvoice'), width: 24, value: (r) => r.sellInvoice ?? '' },
      {
        header: t('tax.sales.note'),
        width: 28,
        value: (r) => (r.unmatchedUnits ? t('tax.sales.unmatched', { units: r.unmatchedUnits }) : ''),
      },
    ],
    pack.sales,
  );
  addSheet(
    wb,
    'Sale_Lots',
    [
      { header: c('date'), width: 12, fmt: 'date', value: (r) => date(r.sale.sellDate) },
      { header: c('symbol'), width: 16, value: (r) => r.sale.symbol },
      { header: t('tax.sales.sellInvoice'), width: 24, value: (r) => r.sale.sellInvoice ?? '' },
      {
        header: t('tax.sales.buyDate'),
        width: 12,
        fmt: 'date',
        value: (r) => (r.part.buyDate ? date(r.part.buyDate) : t('tax.sales.average')),
      },
      { header: c('units'), width: 14, fmt: 7, value: (r) => num(r.part.units) },
      { header: c('costUSD'), width: 14, fmt: 2, value: (r) => num(r.part.costUSD) },
      { header: t('tax.sales.fxBuy'), width: 10, fmt: 4, value: (r) => num(r.part.fxBuy) },
      { header: t('tax.sales.costTHB'), width: 16, fmt: 2, value: (r) => num(r.part.costTHB) },
      { header: t('tax.sales.invoice'), width: 24, value: (r) => r.part.buyInvoice ?? '' },
    ],
    pack.sales.flatMap((sale) => sale.parts.map((part) => ({ sale, part }))),
  );
  addSheet(
    wb,
    'Dividends',
    [
      { header: c('date'), width: 12, fmt: 'date', value: (r) => date(r.payDate) },
      { header: c('symbol'), width: 14, value: (r) => r.symbol },
      { header: c('gross'), width: 14, fmt: 2, value: (r) => num(r.grossUSD) },
      { header: c('wht'), width: 14, fmt: 2, value: (r) => num(r.whtUSD) },
      { header: c('net'), width: 14, fmt: 2, value: (r) => num(r.netUSD) },
      { header: c('rate'), width: 10, fmt: 4, value: (r) => num(r.whtRate) },
      { header: c('origin'), width: 14, value: (r) => (r.estimated ? c('estimated') : c('entered')) },
    ],
    pack.dividends,
  );
  addSheet(
    wb,
    'Transactions',
    [
      { header: c('date'), width: 12, fmt: 'date', value: (r) => date(r.tradeDate) },
      { header: c('type'), width: 8, value: (r) => r.type },
      { header: c('symbol'), width: 16, value: (r) => r.symbol },
      { header: c('units'), width: 14, fmt: 7, value: (r) => num(r.units) },
      { header: c('price'), width: 12, fmt: 4, value: (r) => num(r.unitPrice) },
      { header: c('totalUSD'), width: 14, fmt: 2, value: (r) => num(r.totalUSD) },
      { header: c('totalTHB'), width: 16, fmt: 2, value: (r) => num(r.totalTHB) },
      { header: c('fx'), width: 10, fmt: 4, value: (r) => num(r.fx) },
      { header: t('tax.sales.invoice'), width: 24, value: (r) => r.invoice },
      { header: 'Order ID', width: 18, value: (r) => r.orderId },
    ],
    pack.transactions,
  );
  // Thai stocks and funds: a record for the reader, never in a figure. Left out entirely when there are none.
  if (pack.thaiTrades.length > 0)
    addSheet(
      wb,
      'Thai_Trades',
      [
        { header: c('date'), width: 12, fmt: 'date', value: (r) => date(r.tradeDate) },
        { header: c('type'), width: 8, value: (r) => r.type },
        { header: c('instrument'), width: 14, value: (r) => t(`tax.pack.instrument.${r.instrument}`) },
        { header: c('symbol'), width: 24, value: (r) => r.symbol },
        { header: c('units'), width: 14, fmt: 7, value: (r) => num(r.units) },
        { header: c('price'), width: 12, fmt: 4, value: (r) => num(r.unitPrice) },
        { header: c('feeTHB'), width: 14, fmt: 2, value: (r) => num(r.feeTHB) },
        { header: c('totalTHB'), width: 16, fmt: 2, value: (r) => num(r.totalTHB) },
        { header: t('tax.sales.invoice'), width: 24, value: (r) => r.invoice },
        { header: 'Order ID', width: 18, value: (r) => r.orderId },
        { header: c('exemptStatus'), width: 30, value: () => t('tax.pack.thaiExempt') },
      ],
      pack.thaiTrades,
    );
  addSheet(
    wb,
    'FX',
    [
      { header: c('date'), width: 12, fmt: 'date', value: (r) => date(r.date) },
      { header: c('rate'), width: 12, fmt: 4, value: (r) => num(r.rate) },
      { header: c('fxSource'), width: 36, value: (r) => t(`tax.pack.fxSourceLong.${r.source}`) },
      { header: c('usedFor'), width: 30, value: (r) => t(`tax.pack.usedFor.${r.usedFor}`) },
    ],
    pack.fx,
  );
  addSheet(
    wb,
    'Documents',
    [
      { header: c('file'), width: 48, value: (r) => r.fileName },
      {
        header: c('docType'),
        width: 24,
        value: (r) => t(`tax.pack.docType.${r.docType}`, { defaultValue: r.docType }),
      },
      { header: c('invoice'), width: 24, value: (r) => r.invoice },
      { header: c('date'), width: 12, fmt: 'date', value: (r) => date(r.date) },
      { header: 'SHA-256', width: 66, value: (r) => r.sha256 },
    ],
    pack.documents,
  );
  addRaw(wb, pack);
  addReadme(wb, pack, t);
  return workbookBuffer(wb);
}
