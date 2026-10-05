import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download } from 'lucide-react';
import Decimal from 'decimal.js';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardTitle } from '@/components/ui/card';
import { usePrefs } from '@/app/prefs';
import { formatDate } from '@/lib/formatDate';
import { formatDec } from '@/lib/format';
import type { TaxYearResult } from '@/domain/tax/model';
import type { SaleRow } from '@/domain/tax/salesReport';
import type { TaxData } from './useTaxData';
import { Note, ScrollBox, SimpleTable, thb, usd, yearLabel } from './ui';

const fx = (v: string | null) => (v ? formatDec(v, 4) : '–');
const PAGE = 50;

/**
 * "What did I invest, what did I sell, at what rates?" (user feedback; spec §7.6 item 6). The yearly picture first,
 * then every sale of the chosen year with the purchases it used, ready to show the Revenue Department.
 */
export function SalesTab({ data, result }: { data: TaxData; result: TaxYearResult }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const { sales, principal } = data.model;
  const rows = sales.rows.filter((r) => r.sellDate.startsWith(String(result.year)));
  const [busy, setBusy] = useState(false);
  // A busy year has thousands of sales; draw a page at a time (performance audit: drawing them all froze the page
  // for about a second on every year switch). The Excel file always has every sale.
  const [shown, setShown] = useState(PAGE);
  const [shownYear, setShownYear] = useState(result.year);
  if (shownYear !== result.year) {
    setShownYear(result.year);
    setShown(PAGE);
  }
  const year = yearLabel(result.year, locale);
  const method = t(`tax.settings.${data.raw.settings.costMethod === 'AVERAGE' ? 'average' : 'fifo'}`);

  const download = async () => {
    setBusy(true);
    try {
      const { downloadSalesWorkbook } = await import('./salesWorkbook');
      await downloadSalesWorkbook({ sales, principalSource: principal.source, locale, method, t });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card className="space-y-3" data-testid="sales-years">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>{t('tax.sales.yearsTitle')}</CardTitle>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void download()}
            disabled={busy}
            data-testid="sales-xlsx"
          >
            <Download className="size-4" aria-hidden /> {t('tax.sales.excel')}
          </Button>
        </div>
        {sales.years.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('tax.sales.none')}</p>
        ) : (
          <SimpleTable
            head={[
              t('tax.year'),
              t('tax.sales.newMoney'),
              t('tax.sales.bought'),
              t('tax.sales.soldCost'),
              t('tax.sales.proceeds'),
              t('tax.sales.gain'),
            ]}
            rows={sales.years.map((y) => [
              yearLabel(y.year, locale),
              thb(y.newMoneyTHB),
              thb(y.boughtTHB),
              thb(y.soldCostTHB),
              thb(y.proceedsTHB),
              <span key="g" className={new Decimal(y.gainTHB).lt(0) ? 'text-negative' : ''}>
                {thb(y.gainTHB)}
              </span>,
            ])}
          />
        )}
        <p className="text-xs text-muted-foreground">
          {t(principal.source === 'ESTIMATE' ? 'tax.sales.newMoneyEstimate' : 'tax.sales.newMoneyRecorded')}{' '}
          {t('tax.sales.valuation', { method })}
        </p>
      </Card>

      <Card className="space-y-3" data-testid="sales-rows">
        <CardTitle>{t('tax.sales.rowsTitle', { year, count: rows.length })}</CardTitle>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('tax.sales.noneYear', { year })}</p>
        ) : (
          // Scrolls in its own box; "show more" sits at its foot, where the reader already is.
          <ScrollBox label={t('tax.sales.rowsTitle', { year, count: rows.length })} className="space-y-2 pr-1">
            <ul className="space-y-2">
              {rows.slice(0, shown).map((r) => (
                <SaleItem key={r.txId} r={r} locale={locale} />
              ))}
            </ul>
            {rows.length > shown && (
              <Button variant="secondary" size="sm" onClick={() => setShown((n) => n + PAGE)} data-testid="sales-more">
                {t('tax.sales.more', { count: Math.min(PAGE, rows.length - shown), left: rows.length - shown })}
              </Button>
            )}
          </ScrollBox>
        )}
        <Note>{t('tax.sales.howToUse')}</Note>
      </Card>
    </div>
  );
}

/** One sale: the numbers a person checks (sold, cost, gain, both rates); the purchases behind it on demand. */
function SaleItem({ r, locale }: { r: SaleRow; locale: 'th' | 'en' }) {
  const { t } = useTranslation();
  const loss = new Decimal(r.gainTHB).lt(0);
  const buyDates = r.parts
    .map((p) => p.buyDate)
    .filter((d): d is string => !!d)
    .sort();
  const bought =
    buyDates.length === 0
      ? t('tax.sales.avgOrUnknown')
      : buyDates[0] === buyDates[buyDates.length - 1]
        ? formatDate(buyDates[0], locale)
        : `${formatDate(buyDates[0], locale)} – ${formatDate(buyDates[buyDates.length - 1], locale)}`;
  return (
    <li className="rounded-lg border bg-background text-sm" data-testid={`sale-${r.txId}`}>
      <details>
        <summary className="grid cursor-pointer list-none gap-2 p-3 sm:grid-cols-[1fr_auto] [&::-webkit-details-marker]:hidden">
          <div className="min-w-0 space-y-0.5">
            <div className="font-medium">
              {r.symbol} · {formatDate(r.sellDate, locale)}{' '}
              {r.unmatchedUnits && <Badge tone="warn">{t('tax.sales.unmatched', { units: r.unmatchedUnits })}</Badge>}
            </div>
            <div className="num text-xs text-muted-foreground">
              {t('tax.sales.line', {
                units: formatDec(r.units, 7),
                proceeds: usd(r.proceedsUSD),
                fxSell: fx(r.fxSell),
                cost: usd(r.costUSD),
                fxBuy: fx(r.fxBuy),
                bought,
              })}
            </div>
          </div>
          <div className="num text-left sm:text-right">
            <div className="text-xs text-muted-foreground">
              {t('tax.sales.minus', { proceeds: thb(r.proceedsTHB), cost: thb(r.costTHB) })}
            </div>
            <div className={loss ? 'font-semibold text-negative' : 'font-semibold text-positive'}>
              {loss ? '▼' : '▲'} {thb(r.gainTHB)}
            </div>
          </div>
        </summary>
        <div className="space-y-2 border-t p-3">
          <SimpleTable
            head={[
              t('tax.sales.buyDate'),
              t('tax.sales.units'),
              t('tax.sales.costUSD'),
              t('tax.sales.fx'),
              t('tax.sales.costTHB'),
              t('tax.sales.invoice'),
            ]}
            rows={r.parts.map((p) => [
              p.buyDate ? formatDate(p.buyDate, locale) : t('tax.sales.average'),
              formatDec(p.units, 7),
              usd(p.costUSD),
              fx(p.fxBuy),
              thb(p.costTHB),
              p.buyInvoice ?? '–',
            ])}
          />
          <p className="num text-xs text-muted-foreground">
            {t('tax.sales.sellRef', { invoice: r.sellInvoice ?? '–', fxPart: thb(r.fxComponentTHB) })}
          </p>
        </div>
      </details>
    </li>
  );
}
