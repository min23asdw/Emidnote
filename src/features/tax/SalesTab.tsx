import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Download } from 'lucide-react';
import Decimal from 'decimal.js';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardTitle } from '@/components/ui/card';
import { usePrefs } from '@/app/prefs';
import { formatDate, formatDateRange } from '@/lib/formatDate';
import { useShownMoney } from '@/app/useShownDec';
import type { SaleRow } from '@/domain/tax/salesReport';
import type { TaxData } from './useTaxData';
import { cn } from '@/lib/cn';
import { SaleLots } from './SaleLots';
import { Note, ScrollBox, SimpleTable, yearLabel } from './ui';

const PAGE = 50;

/**
 * "What did I invest, what did I sell, at what rates?" (user feedback; spec §7.6 item 6). The yearly picture first,
 * then every sale of the chosen year with the purchases it used, ready to show the Revenue Department.
 */
export function SalesTab({ data, year: taxYear }: { data: TaxData; year: number }) {
  const { t } = useTranslation();
  const { thb } = useShownMoney('real');
  const { locale } = usePrefs();
  const { sales, principal } = data.model;
  const rows = sales.rows.filter((r) => r.sellDate.startsWith(String(taxYear)));
  const [busy, setBusy] = useState(false);
  // A busy year has thousands of sales; draw a page at a time (performance audit: drawing them all froze the page
  // for about a second on every year switch). The Excel file always has every sale.
  const [shown, setShown] = useState(PAGE);
  const [shownYear, setShownYear] = useState(taxYear);
  if (shownYear !== taxYear) {
    setShownYear(taxYear);
    setShown(PAGE);
  }
  const year = yearLabel(taxYear, locale);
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

  // Every amount here goes through useShownMoney, so mask mode prints placeholders and nothing needs blurring.
  return (
    <div className="space-y-4" data-mask-text>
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
          <>
            {/* Six columns scrolled sideways on a phone: one small card per year there, the table from sm up. */}
            <ul className="space-y-2 sm:hidden" data-testid="sales-years-cards">
              {sales.years.map((y) => (
                <li key={y.year} className="space-y-2 rounded-lg border bg-background p-3 text-sm">
                  <div className="flex items-end justify-between gap-3">
                    <span className="font-medium">{yearLabel(y.year, locale)}</span>
                    <span className="text-right">
                      <span className="block text-xs text-muted-foreground">{t('tax.sales.gain')}</span>
                      <span className={cn('num font-semibold', new Decimal(y.gainTHB).lt(0) && 'text-negative')}>
                        {thb(y.gainTHB)}
                      </span>
                    </span>
                  </div>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
                    <Figure label={t('tax.sales.newMoney')} value={thb(y.newMoneyTHB)} />
                    <Figure label={t('tax.sales.bought')} value={thb(y.boughtTHB)} />
                    <Figure label={t('tax.sales.soldCost')} value={thb(y.soldCostTHB)} />
                    <Figure label={t('tax.sales.proceeds')} value={thb(y.proceedsTHB)} />
                  </dl>
                </li>
              ))}
            </ul>
            <SimpleTable
              className="hidden sm:block"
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
          </>
        )}
        <p className="text-xs text-muted-foreground">
          {t(principal.source === 'ESTIMATE' ? 'tax.sales.newMoneyEstimate' : 'tax.sales.newMoneyRecorded')}{' '}
          {t('tax.sales.valuation', { method })}
        </p>
      </Card>

      <Card className="space-y-3" data-testid="sales-rows">
        <CardTitle>{t('tax.sales.rowsTitle', { year, count: rows.length })}</CardTitle>
        {/* Before the list: on a phone the list runs long, and the hint is what tells you a sale can be opened. */}
        {rows.length > 0 && <Note>{t('tax.sales.howToUse')}</Note>}
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('tax.sales.noneYear', { year })}</p>
        ) : (
          // From sm up it scrolls in its own box; on a phone the page itself scrolls (user feedback: a box inside a
          // scrolling page showed two and a half sales at a time). "Show more" keeps the drawn count small either way.
          <ScrollBox
            label={t('tax.sales.rowsTitle', { year, count: rows.length })}
            className="space-y-2 max-sm:max-h-none max-sm:overflow-visible sm:pr-1"
          >
            <ul className="space-y-2">
              {rows.slice(0, shown).map((r) => (
                <SaleItem key={r.txId} r={r} locale={locale} />
              ))}
            </ul>
            {rows.length > shown && (
              <Button
                variant="secondary"
                size="sm"
                className="w-full sm:w-auto"
                onClick={() => setShown((n) => n + PAGE)}
                data-testid="sales-more"
              >
                {t('tax.sales.more', { count: Math.min(PAGE, rows.length - shown), left: rows.length - shown })}
              </Button>
            )}
          </ScrollBox>
        )}
      </Card>
    </div>
  );
}

/** One sale: the numbers a person checks (sold, cost, gain, both rates); the purchases behind it on demand. */
function SaleItem({ r, locale }: { r: SaleRow; locale: 'th' | 'en' }) {
  const { t } = useTranslation();
  const { thb, usd, fx, dec } = useShownMoney('real');
  const loss = new Decimal(r.gainTHB).lt(0);
  const buyDates = r.parts
    .map((p) => p.buyDate)
    .filter((d): d is string => !!d)
    .sort();
  const first = buyDates[0];
  const last = buyDates.at(-1);
  const bought = first && last ? formatDateRange(first, last, locale) : t('tax.sales.avgOrUnknown');
  // Three levels, so the eye lands on what matters first (user feedback: readable, compact on a phone):
  // 1. the share and its gain, large; 2. baht sold and cost, labelled inline; 3. USD × rate, units, purchase dates,
  // small and muted. The chevron says the card opens.
  return (
    <li className="rounded-lg border bg-background text-sm" data-testid={`sale-${r.txId}`}>
      <details className="group">
        <summary className="cursor-pointer list-none space-y-1.5 px-3 py-2.5 [&::-webkit-details-marker]:hidden">
          <div className="flex items-center justify-between gap-3">
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="text-base font-semibold">{r.symbol}</span>
              <span className="num truncate text-xs text-muted-foreground">{formatDate(r.sellDate, locale)}</span>
            </span>
            <span className="flex shrink-0 items-center gap-1">
              <span className={cn('num text-base font-semibold', loss ? 'text-negative' : 'text-positive')}>
                {loss ? '▼' : '▲'} {thb(r.gainTHB)}
              </span>
              <ChevronDown
                className="size-4 text-muted-foreground transition-transform group-open:rotate-180"
                aria-hidden
              />
            </span>
          </div>
          {r.unmatchedUnits && <Badge tone="warn">{t('tax.sales.unmatched', { units: r.unmatchedUnits })}</Badge>}
          <dl className="grid grid-cols-2 gap-x-4 sm:grid-cols-[repeat(2,minmax(0,16rem))]">
            <Amount
              label={t('tax.sales.soldShort')}
              value={thb(r.proceedsTHB)}
              sub={`${usd(r.proceedsUSD)} × ${fx(r.fxSell)}`}
            />
            <Amount
              label={t('tax.sales.costShort')}
              value={thb(r.costTHB)}
              sub={`${usd(r.costUSD)} × ${fx(r.fxBuy)}`}
            />
          </dl>
          <p className="num text-xs text-muted-foreground">
            {t('tax.sales.unitsCount', { units: trimZeros(dec(r.units, 7)) })} ·{' '}
            {buyDates.length === 0 ? bought : t('tax.sales.boughtOn', { dates: bought })}
          </p>
        </summary>
        <div className="space-y-2 border-t p-3">
          <SaleLots parts={r.parts} locale={locale} />
          <p className="num text-xs break-all text-muted-foreground">
            {t('tax.sales.sellRef', { invoice: r.sellInvoice ?? '–', fxPart: thb(r.fxComponentTHB) })}
          </p>
        </div>
      </details>
    </li>
  );
}

/** "40.0000000" → "40", "0.1464500" → "0.14645": the full precision stays, the padding goes. */
const trimZeros = (s: string) => (s.includes('.') ? s.replace(/\.?0+$/, '') : s);

/** A baht figure with its short label on the same line, and the USD × rate behind it beneath. */
function Amount({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="grid min-w-0 grid-cols-[auto_1fr] items-baseline gap-x-1.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="num font-medium">{value}</dd>
      <dd className="num col-span-2 truncate text-xs text-muted-foreground">{sub}</dd>
    </div>
  );
}

function Figure({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="num font-medium">{value}</dd>
      {sub && <dd className="num text-xs text-muted-foreground">{sub}</dd>}
    </div>
  );
}
