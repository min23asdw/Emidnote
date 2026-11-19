import { useTranslation } from 'react-i18next';

/**
 * A picture of the workbook a button makes (user feedback: "กดแล้วแสดงรูปว่าได้ excel แบบนี้นะ"). Drawn as a small
 * spreadsheet so it follows the language and needs no image file; the rows are made-up examples, not anyone's data.
 */
interface SheetPreviewProps {
  sheets: readonly string[];
  active: number;
  headers: readonly string[];
  rows: readonly (readonly string[])[];
  /** Columns from this index on are numbers (right-aligned). */
  numbersFrom: number;
  testId: string;
}

const COL = 'ABCDEFGHIJKL';

function SheetPreview({ sheets, active, headers, rows, numbersFrom, testId }: SheetPreviewProps) {
  return (
    <figure
      className="overflow-hidden rounded-lg border bg-white text-[11px] text-neutral-900 shadow-sm"
      data-testid={testId}
    >
      <div className="overflow-x-auto">
        <table className="w-max min-w-full border-collapse">
          <thead>
            <tr className="bg-neutral-100 text-neutral-500">
              <th className="w-7 border border-neutral-200" />
              {headers.map((_, i) => (
                <th key={i} className="border border-neutral-200 px-2 font-normal">
                  {COL[i]}
                </th>
              ))}
            </tr>
            <tr>
              <td className="border border-neutral-200 bg-neutral-100 text-center text-neutral-500">1</td>
              {headers.map((h) => (
                <th
                  key={h}
                  className="border border-[#0f5f57] bg-[#127369] px-2 py-1 text-left font-semibold whitespace-nowrap text-white"
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="tour-row" style={{ animationDelay: `${120 + i * 70}ms` }}>
                <td className="border border-neutral-200 bg-neutral-100 text-center text-neutral-500">{i + 2}</td>
                {r.map((c, j) => (
                  <td
                    key={j}
                    className={`border border-neutral-200 px-2 py-0.5 whitespace-nowrap ${j >= numbersFrom ? 'text-right tabular-nums' : ''}`}
                  >
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <figcaption className="flex gap-px overflow-x-auto border-t border-neutral-200 bg-neutral-100">
        <span className="px-2 py-1 text-neutral-500">+</span>
        {sheets.map((s, i) => (
          <span
            key={s}
            className={
              i === active
                ? 'border-b-2 border-[#127369] bg-white px-3 py-1 font-semibold whitespace-nowrap'
                : 'px-3 py-1 whitespace-nowrap text-neutral-600'
            }
          >
            {s}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

const TX_ROWS = [
  ['18/11/2026', 'BUY', 'GOOGL', 'XNAS', '0.0206600', '283.1559', 'USD', '5.85', '197.10'],
  ['17/11/2026', 'BUY', 'NVDA', 'XNAS', '0.2668139', '152.1660', 'USD', '40.60', '1,368.91'],
  ['13/11/2026', 'BUY', 'MSFT', 'XNAS', '0.0760713', '525.0338', 'USD', '39.94', '1,346.80'],
  ['12/11/2026', 'SELL', 'TSLA', 'XNAS', '0.2529468', '395.3400', 'USD', '100.00', '3,359.75'],
  ['10/11/2026', 'SELL', 'SBLK', 'XNAS', '1.8385057', '27.1960', 'USD', '50.00', '1,662.15'],
  ['09/11/2026', 'BUY', 'NVDA', 'XNAS', '0.1684649', '176.6540', 'USD', '29.76', '993.96'],
  ['05/11/2026', 'BUY', 'TSM', 'XNYS', '0.1670536', '357.5499', 'USD', '59.73', '1,990.72'],
  ['05/11/2026', 'BUY', 'META', 'XNAS', '0.0412870', '601.2400', 'USD', '24.82', '827.38'],
];

const SALES_ROWS = [
  ['14/04/2026', 'KO', '0.2218463', '15.97', '33.5761', '536.21', '14.27', '34.3424', '490.02', '46.19'],
  ['24/04/2026', 'IEUS', '0.2323857', '13.80', '33.3732', '460.55', '13.07', '34.2181', '447.23', '13.32'],
  ['23/06/2026', 'META', '0.1463122', '99.84', '32.8100', '3,275.75', '87.91', '33.8095', '2,972.26', '303.49'],
  ['23/06/2026', 'MSFT', '0.3139915', '149.76', '32.8100', '4,913.63', '130.34', '33.6111', '4,380.71', '532.92'],
  ['23/06/2026', 'INTC', '10.0000000', '210.46', '32.8100', '6,905.19', '211.84', '33.6076', '7,119.38', '-214.19'],
  ['25/06/2026', 'NVDA', '3.0000000', '453.32', '32.4470', '14,708.87', '361.87', '33.0693', '11,966.76', '2,742.11'],
  ['15/07/2026', 'AMD', '0.1287532', '19.97', '32.3075', '645.18', '12.35', '33.8466', '417.99', '227.19'],
];

export function TxWorkbookPreview() {
  const { t } = useTranslation();
  return (
    <SheetPreview
      testId="tour-xlsx"
      sheets={t('tour.xlsx.txSheets', { returnObjects: true }) as string[]}
      active={0}
      headers={t('tour.xlsx.txCols', { returnObjects: true }) as string[]}
      rows={TX_ROWS}
      numbersFrom={4}
    />
  );
}

export function SalesWorkbookPreview() {
  const { t } = useTranslation();
  return (
    <SheetPreview
      testId="tour-sales-xlsx"
      sheets={t('tour.xlsx.salesSheets', { returnObjects: true }) as string[]}
      active={1}
      headers={t('tour.xlsx.salesCols', { returnObjects: true }) as string[]}
      rows={SALES_ROWS}
      numbersFrom={2}
    />
  );
}
