import { memo, useMemo, useState } from 'react';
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
import { Note, SimpleTable, yearLabel } from './ui';

const PAGE = 50;
/** Phone: stock and gain on the first line, the two amounts side by side. From sm: one aligned row per sale. */
const SALE_GRID =
  'grid grid-cols-2 sm:grid-cols-[minmax(6.5rem,0.8fr)_1fr_1fr_minmax(9rem,auto)] sm:items-center sm:gap-x-4';

/**
 * "What did I invest, what did I sell, at what rates?" (user feedback; spec §7.6 item 6). The yearly picture first,
 * then every sale of the chosen year with the purchases it used, ready to show the Revenue Department.
 */
export function SalesTab({ data, year: taxYear }: { data: TaxData; year: number }) {
  const { t } = useTranslation();
  const { thb } = useShownMoney('real');
  const { locale } = usePrefs();
  const { sales, principal } = data.model;
  // Memoised: a busy year has thousands of sales, and "show more" re-renders this component each time.
  const rows = useMemo(() => sales.rows.filter((r) => r.sellDate.startsWith(String(taxYear))), [sales.rows, taxYear]);
  const losses = useMemo(() => rows.filter((r) => new Decimal(r.gainTHB).lt(0)).length, [rows]);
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
  const picked = sales.years.find((y) => y.year === taxYear);
  const gainNeg = !!picked && new Decimal(picked.gainTHB).lt(0);
  return (
    <div className="space-y-4" data-mask-text>
      {picked && (
        <section
          aria-label={t('tax.sales.summaryOf', { year })}
          className="grid grid-cols-2 gap-3 lg:grid-cols-4"
          data-testid="sales-year-summary"
        >
          {/* The answer first: did the year end in gain or loss. Tinted and larger; the three beside it are the working. */}
          <div
            className={cn(
              'col-span-2 rounded-card border p-4 lg:col-span-1',
              gainNeg ? 'border-negative/25 bg-negative/5' : 'border-positive/25 bg-positive/5',
            )}
          >
            <p className="text-sm text-muted-foreground">{t('tax.sales.gain')}</p>
            <p className={cn('num mt-1 text-2xl font-semibold', gainNeg ? 'text-negative' : 'text-positive')}>
              {gainNeg ? '▼' : '▲'} {thb(picked.gainTHB)}
            </p>
          </div>
          <Tile label={t('tax.sales.proceeds')} value={thb(picked.proceedsTHB)} />
          <Tile label={t('tax.sales.soldCost')} value={thb(picked.soldCostTHB)} />
          <Tile
            className="col-span-2 lg:col-span-1"
            label={t('tax.sales.count')}
            value={String(rows.length)}
            sub={t('tax.sales.winLoss', { win: rows.length - losses, loss: losses })}
          />
        </section>
      )}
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
                <li
                  key={y.year}
                  aria-current={y.year === taxYear ? 'true' : undefined}
                  className={cn(
                    'space-y-2 rounded-lg border bg-background p-3 text-sm',
                    y.year === taxYear && 'border-primary/40 bg-primary/5',
                  )}
                >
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
                <span key="y" className={cn(y.year === taxYear && 'font-semibold text-primary')}>
                  {yearLabel(y.year, locale)}
                  {y.year === taxYear && <span className="sr-only"> ({t('tax.sales.pickYear')})</span>}
                </span>,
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
          // One page-level scroll, no box inside the page (user feedback: a box inside a scrolling page showed two and
          // a half sales at a time). "Show more" keeps the drawn count small.
          <div className="space-y-2">
            <div
              className={cn(SALE_GRID, 'hidden border border-transparent px-3 text-xs text-muted-foreground sm:grid')}
              aria-hidden
            >
              <span>{t('tax.sales.colStock')}</span>
              <span>{t('tax.sales.soldShort')}</span>
              <span>{t('tax.sales.costShort')}</span>
              <span className="text-right">{t('tax.sales.gain')}</span>
            </div>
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
          </div>
        )}
      </Card>
    </div>
  );
}

/** One sale: the numbers a person checks (sold, cost, gain, both rates); the purchases behind it on demand. */
const SaleItem = memo(function SaleItem({ r, locale }: { r: SaleRow; locale: 'th' | 'en' }) {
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
        <summary
          className={cn(
            SALE_GRID,
            'cursor-pointer list-none gap-y-1.5 rounded-lg px-3 py-2.5 transition-colors duration-150 hover:bg-muted/40 group-open:rounded-b-none [&::-webkit-details-marker]:hidden',
          )}
        >
          <span className="flex min-w-0 items-baseline gap-2 sm:order-1 sm:flex-col sm:items-start sm:gap-0">
            <span className="text-base font-semibold">{r.symbol}</span>
            <span className="num truncate text-xs text-muted-foreground">{formatDate(r.sellDate, locale)}</span>
          </span>
          <span className="flex items-center justify-end gap-1 sm:order-4">
            <span
              className={cn(
                'num rounded-md px-2 py-0.5 text-base font-semibold',
                loss ? 'bg-negative/10 text-negative' : 'bg-positive/10 text-positive',
              )}
            >
              {loss ? '▼' : '▲'} {thb(r.gainTHB)}
            </span>
            <ChevronDown
              className="size-4 text-muted-foreground transition-transform duration-200 group-open:rotate-180"
              aria-hidden
            />
          </span>
          <dl className="contents">
            <Amount
              className="sm:order-2"
              label={t('tax.sales.soldShort')}
              value={thb(r.proceedsTHB)}
              sub={`${usd(r.proceedsUSD)} × ${fx(r.fxSell)}`}
            />
            <Amount
              className="sm:order-3"
              label={t('tax.sales.costShort')}
              value={thb(r.costTHB)}
              sub={`${usd(r.costUSD)} × ${fx(r.fxBuy)}`}
            />
          </dl>
          <span className="col-span-2 space-y-1 sm:order-5 sm:col-span-4">
            {r.unmatchedUnits && <Badge tone="warn">{t('tax.sales.unmatched', { units: r.unmatchedUnits })}</Badge>}
            <span className="num block text-xs text-muted-foreground">
              {t('tax.sales.unitsCount', { units: trimZeros(dec(r.units, 7)) })} ·{' '}
              {buyDates.length === 0 ? bought : t('tax.sales.boughtOn', { dates: bought })}
            </span>
          </span>
        </summary>
        <div className="animate-fade-in space-y-2 border-t p-3">
          <SaleLots parts={r.parts} locale={locale} />
          <p className="num text-xs break-all text-muted-foreground">
            {t('tax.sales.sellRef', { invoice: r.sellInvoice ?? '–', fxPart: thb(r.fxComponentTHB) })}
          </p>
        </div>
      </details>
    </li>
  );
});

/** "40.0000000" → "40", "0.1464500" → "0.14645": the full precision stays, the padding goes. */
const trimZeros = (s: string) => (s.includes('.') ? s.replace(/\.?0+$/, '') : s);

/** A baht figure with its short label on the same line, and the USD × rate behind it beneath. */
function Amount({ label, value, sub, className }: { label: string; value: string; sub: string; className?: string }) {
  return (
    <div className={cn('grid min-w-0 grid-cols-[auto_1fr] items-baseline gap-x-1.5 sm:grid-cols-1', className)}>
      <dt className="text-xs text-muted-foreground sm:sr-only">{label}</dt>
      <dd className="num font-medium">{value}</dd>
      <dd className="num col-span-2 truncate text-xs text-muted-foreground sm:col-span-1">{sub}</dd>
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

/** One supporting figure of the year summary. */
function Tile({ label, value, sub, className }: { label: string; value: string; sub?: string; className?: string }) {
  return (
    <div className={cn('rounded-card border bg-card p-4 shadow-sm', className)}>
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="num mt-1 text-xl font-semibold">{value}</p>
      {sub && <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}
