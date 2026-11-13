import { useTranslation } from 'react-i18next';
import { formatDate } from '@/lib/formatDate';
import { formatDec } from '@/lib/format';
import type { SaleRow } from '@/domain/tax/salesReport';
import { thb, usd } from './ui';
import { InvoiceActions, useInvoiceViewer } from './InvoiceDoc';

const fx = (v: string | null) => (v ? formatDec(v, 4) : '–');

/**
 * The purchases a sale's cost came from, one line each (date and baht cost, then units × USD × rate, then the
 * invoice). Shared by the sale detail on Transactions and the Sales and cost view: a six-column table scrolled
 * sideways on a phone and broke each date over three lines (checked on real data).
 */
export function SaleLots({ parts, locale }: { parts: SaleRow['parts']; locale: 'th' | 'en' }) {
  const { t } = useTranslation();
  const invoices = useInvoiceViewer();
  return (
    <>
      {invoices.viewer}
      <ul className="divide-y rounded-lg border text-sm" data-testid="sale-cost-lots">
        {parts.map((p, i) => (
          <li key={i} className="space-y-0.5 px-3 py-2">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="font-medium">{p.buyDate ? formatDate(p.buyDate, locale) : t('tax.sales.average')}</span>
              <span className="num">{thb(p.costTHB)}</span>
            </div>
            <div className="num text-xs text-muted-foreground">
              {t('tx.cost.lot', { units: formatDec(p.units, 7), usd: usd(p.costUSD), fx: fx(p.fxBuy) })}
            </div>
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
          </li>
        ))}
      </ul>
    </>
  );
}
