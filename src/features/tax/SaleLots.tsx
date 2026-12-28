import { useTranslation } from 'react-i18next';
import { formatDate } from '@/lib/formatDate';
import { useShownMoney } from '@/app/useShownDec';
import { cn } from '@/lib/cn';
import type { SaleRow } from '@/domain/tax/salesReport';
import { InvoiceActions, useInvoiceViewer } from './InvoiceDoc';

/**
 * Stacked on a phone; two lines per purchase from 36rem (the side sheet of a transaction); from 48rem, one aligned row per purchase. Every column but the
 * last has a fixed width: `auto` would be sized per row, and each row is its own grid, so the columns would drift
 * out of line with the heading.
 */
const LOT_GRID =
  'grid grid-cols-2 px-3 @xl:grid-cols-[1fr_auto] @xl:items-center @xl:gap-x-4 @3xl:grid-cols-[8rem_9rem_12rem_9rem_minmax(0,1fr)]';

/**
 * The purchases a sale's cost came from, one line each (date and baht cost, then units × USD × rate, then the
 * invoice). Shared by the sale detail on Transactions and the Sales and cost view: a six-column table scrolled
 * sideways on a phone and broke each date over three lines (checked on real data).
 */
export function SaleLots({ parts, locale }: { parts: SaleRow['parts']; locale: 'th' | 'en' }) {
  const { t } = useTranslation();
  const { thb, usd, fx, dec } = useShownMoney('real');
  const invoices = useInvoiceViewer();
  // Container query, not a viewport one: the same list sits in the wide card of the Sales view (a table-like row
  // per purchase, columns lined up under one heading) and in the narrow side sheet of a transaction (stacked).
  return (
    <>
      {invoices.viewer}
      <div className="@container overflow-hidden rounded-lg border text-sm">
        <div className={cn(LOT_GRID, 'hidden bg-muted/50 py-1.5 text-xs text-muted-foreground @3xl:grid')} aria-hidden>
          <span>{t('tax.sales.buyDate')}</span>
          <span>{t('tax.sales.units')}</span>
          <span>{t('tax.sales.colLot')}</span>
          <span className="text-right">{t('tax.sales.costTHB')}</span>
          <span>{t('tax.sales.invoice')}</span>
        </div>
        <ul className="divide-y" data-testid="sale-cost-lots">
          {parts.map((p, i) => (
            <li
              key={i}
              className={cn(
                LOT_GRID,
                'gap-y-0.5 py-2 transition-colors duration-150 even:bg-muted/40 @3xl:hover:bg-primary/10',
              )}
            >
              <span className="font-medium @3xl:order-1">
                {p.buyDate ? formatDate(p.buyDate, locale) : t('tax.sales.average')}
              </span>
              <span className="num text-right @3xl:order-4 @3xl:font-medium" data-mask-text>
                {thb(p.costTHB)}
              </span>
              <div
                className="num col-span-2 text-xs text-muted-foreground @xl:col-span-1 @3xl:contents @3xl:text-sm @3xl:text-foreground"
                data-mask-text
              >
                <span className="@3xl:order-2">{t('tax.sales.unitsCount', { units: dec(p.units, 7) })}</span>
                <span aria-hidden className="@3xl:hidden">
                  {' '}
                  ·{' '}
                </span>
                <span className="@3xl:order-3">
                  {usd(p.costUSD)} × {fx(p.fxBuy)} <span className="@3xl:hidden">{t('tax.sales.fxUnit')}</span>
                </span>
              </div>
              <div className="col-span-2 @xl:col-span-1 @3xl:order-5">
                {p.buyDoc ? (
                  <InvoiceActions
                    invoice={p.buyInvoice}
                    docRef={p.buyDoc}
                    missing={invoices.missing === p.buyDoc.id}
                    onView={(ref) => void invoices.view(ref, p.buyInvoice)}
                    onDownload={(ref) => void invoices.download(ref)}
                  />
                ) : (
                  p.buyInvoice && <div className="num text-xs break-all text-muted-foreground">{p.buyInvoice}</div>
                )}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
