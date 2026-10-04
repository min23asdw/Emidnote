import ExcelJS from 'exceljs';
import type { TFunction } from 'i18next';
import type { SalesReport } from '@/domain/tax/salesReport';
import { excelDate, num, numFmt, styleHeader } from '@/export/xlsxStyle';
import { fileDate, saveFile, XLSX_TYPE } from '@/export/download';

/**
 * The sales report as a workbook (loaded on click, so ExcelJS never weighs on the page): yearly summary, one row per
 * sale, and every purchase lot behind each sale with its Dime invoice — the per-transaction table of spec §7.6 item 6.
 * Same look as the main export (spec §7.7): bold header, frozen first row, autofilter, real numbers and dates.
 */
export async function downloadSalesWorkbook(input: {
  sales: SalesReport;
  principalSource: 'RECORDED' | 'ESTIMATE';
  locale: 'th' | 'en';
  method: string;
  t: TFunction;
}): Promise<void> {
  const { sales, t } = input;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'EmidNote';

  const years = wb.addWorksheet(t('tax.sales.sheetYears'));
  years.columns = [
    { header: t('tax.year'), key: 'year', width: 10 },
    { header: t('tax.sales.newMoney'), key: 'newMoneyTHB', width: 18, style: { numFmt: numFmt(2) } },
    { header: t('tax.sales.bought'), key: 'boughtTHB', width: 18, style: { numFmt: numFmt(2) } },
    { header: t('tax.sales.soldCost'), key: 'soldCostTHB', width: 18, style: { numFmt: numFmt(2) } },
    { header: t('tax.sales.proceeds'), key: 'proceedsTHB', width: 18, style: { numFmt: numFmt(2) } },
    { header: t('tax.sales.gain'), key: 'gainTHB', width: 18, style: { numFmt: numFmt(2) } },
    { header: `${t('tax.sales.gain')} (USD)`, key: 'gainUSD', width: 16, style: { numFmt: numFmt(2) } },
    { header: t('tax.sales.count'), key: 'sales', width: 10 },
  ];
  for (const y of sales.years) {
    years.addRow({
      year: input.locale === 'th' ? y.year + 543 : y.year,
      newMoneyTHB: num(y.newMoneyTHB),
      boughtTHB: num(y.boughtTHB),
      soldCostTHB: num(y.soldCostTHB),
      proceedsTHB: num(y.proceedsTHB),
      gainTHB: num(y.gainTHB),
      gainUSD: num(y.gainUSD),
      sales: y.sales,
    });
  }
  styleHeader(years, years.columns.length);
  years.addRow([]);
  years.addRow([t(input.principalSource === 'ESTIMATE' ? 'tax.sales.newMoneyEstimate' : 'tax.sales.newMoneyRecorded')]);
  years.addRow([t('tax.sales.valuation', { method: input.method })]);

  const rows = wb.addWorksheet(t('tax.sales.sheetSales'));
  rows.columns = [
    { header: t('tax.sales.sellDate'), key: 'sellDate', width: 12, style: { numFmt: 'dd/mm/yyyy' } },
    { header: t('tax.sales.symbol'), key: 'symbol', width: 18 },
    { header: t('tax.sales.units'), key: 'units', width: 14, style: { numFmt: numFmt(7) } },
    { header: t('tax.sales.proceedsUSD'), key: 'proceedsUSD', width: 14, style: { numFmt: numFmt(2) } },
    { header: t('tax.sales.fxSell'), key: 'fxSell', width: 10, style: { numFmt: numFmt(4) } },
    { header: t('tax.sales.proceeds'), key: 'proceedsTHB', width: 16, style: { numFmt: numFmt(2) } },
    { header: t('tax.sales.costUSD'), key: 'costUSD', width: 14, style: { numFmt: numFmt(2) } },
    { header: t('tax.sales.fxBuy'), key: 'fxBuy', width: 10, style: { numFmt: numFmt(4) } },
    { header: t('tax.sales.costTHB'), key: 'costTHB', width: 16, style: { numFmt: numFmt(2) } },
    { header: `${t('tax.sales.gain')} (USD)`, key: 'gainUSD', width: 14, style: { numFmt: numFmt(2) } },
    { header: t('tax.sales.gain'), key: 'gainTHB', width: 16, style: { numFmt: numFmt(2) } },
    { header: t('tax.sales.fxPartCol'), key: 'fxComponentTHB', width: 16, style: { numFmt: numFmt(2) } },
    { header: t('tax.sales.sellInvoice'), key: 'sellInvoice', width: 24 },
    { header: t('tax.sales.note'), key: 'note', width: 28 },
  ];
  for (const r of sales.rows) {
    rows.addRow({
      sellDate: excelDate(r.sellDate),
      symbol: r.symbol,
      units: num(r.units),
      proceedsUSD: num(r.proceedsUSD),
      fxSell: num(r.fxSell),
      proceedsTHB: num(r.proceedsTHB),
      costUSD: num(r.costUSD),
      fxBuy: num(r.fxBuy),
      costTHB: num(r.costTHB),
      gainUSD: num(r.gainUSD),
      gainTHB: num(r.gainTHB),
      fxComponentTHB: num(r.fxComponentTHB),
      sellInvoice: r.sellInvoice ?? '',
      note: r.unmatchedUnits ? t('tax.sales.unmatched', { units: r.unmatchedUnits }) : '',
    });
  }
  styleHeader(rows, rows.columns.length);

  const lots = wb.addWorksheet(t('tax.sales.sheetLots'));
  lots.columns = [
    { header: t('tax.sales.sellDate'), key: 'sellDate', width: 12, style: { numFmt: 'dd/mm/yyyy' } },
    { header: t('tax.sales.symbol'), key: 'symbol', width: 18 },
    { header: t('tax.sales.sellInvoice'), key: 'sellInvoice', width: 24 },
    { header: t('tax.sales.buyDate'), key: 'buyDate', width: 12, style: { numFmt: 'dd/mm/yyyy' } },
    { header: t('tax.sales.units'), key: 'units', width: 14, style: { numFmt: numFmt(7) } },
    { header: t('tax.sales.costUSD'), key: 'costUSD', width: 14, style: { numFmt: numFmt(2) } },
    { header: t('tax.sales.fxBuy'), key: 'fxBuy', width: 10, style: { numFmt: numFmt(4) } },
    { header: t('tax.sales.costTHB'), key: 'costTHB', width: 16, style: { numFmt: numFmt(2) } },
    { header: t('tax.sales.invoice'), key: 'buyInvoice', width: 24 },
  ];
  for (const r of sales.rows) {
    for (const p of r.parts) {
      lots.addRow({
        sellDate: excelDate(r.sellDate),
        symbol: r.symbol,
        sellInvoice: r.sellInvoice ?? '',
        buyDate: p.buyDate ? excelDate(p.buyDate) : t('tax.sales.average'),
        units: num(p.units),
        costUSD: num(p.costUSD),
        fxBuy: num(p.fxBuy),
        costTHB: num(p.costTHB),
        buyInvoice: p.buyInvoice ?? '',
      });
    }
  }
  styleHeader(lots, lots.columns.length);

  const buf = await wb.xlsx.writeBuffer();
  saveFile(buf as ArrayBuffer, `EmidNote_Sales_${fileDate()}.xlsx`, XLSX_TYPE);
}
