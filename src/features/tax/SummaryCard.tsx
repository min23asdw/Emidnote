import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import Decimal from 'decimal.js';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/cn';
import { usePrefs } from '@/app/prefs';
import { formatDate } from '@/lib/formatDate';
import { taxTable } from '@/domain/tax/brackets';
import type { TaxYearResult } from '@/domain/tax/model';
import type { TaxData } from './useTaxData';
import { InfoTip, pct, thb, yearLabel } from './ui';
import { AbroadSummary } from './AbroadSplit';

const gt0 = (v: string) => new Decimal(v).gt(0);

/** [label, amount, explanation, emphasis] */
type Line = readonly [string, string, string, ('sub' | 'total' | 'result')?];

/**
 * The page's answer first (user feedback: "ใช้งานยาก", and "where does ฿140,000 come from?"): how much tax is still
 * due, then every step of the calculation as one line with what it is and where the number came from.
 */
export function SummaryCard({ data, result }: { data: TaxData; result: TaxYearResult }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const m = result.main;
  const year = yearLabel(result.year, locale);
  const payable = new Decimal(m.payable);
  const th = result.thai;
  const otherWht = new Decimal(m.whtPaid).minus(th.includedCreditTHB).minus(th.includedWhtTHB).toFixed();
  const thaiIn = new Decimal(th.includedIncomeTHB).plus(th.includedCreditTHB);
  const otherOnly = new Decimal(m.assessable.other).minus(thaiIn).toFixed();
  const foreign = new Decimal(m.assessable.total).minus(m.assessable.other);
  const table = taxTable(result.year).table;
  const { filing } = table;
  // What came home this year and how much of it was your own money (user feedback: principal in plain words).
  const home = result.foreign;
  const homePrincipal = home ? new Decimal(home.principalTHB).plus(home.pre2024THB) : new Decimal(0);
  const homeIncome = home ? new Decimal(home.remittedTHB).minus(homePrincipal) : new Decimal(0);
  const nothingYet = !gt0(m.assessable.total);

  const headline = payable.gt(0)
    ? t('tax.sum.pay', { year, v: thb(payable.toFixed()) })
    : payable.lt(0)
      ? t('tax.sum.refund', { year, v: thb(payable.abs().toFixed()) })
      : t('tax.sum.none', { year });

  // Zero-value income lines are left out to keep it short.
  const lines: Line[] = [
    ...(gt0(otherOnly) ? [[t('tax.sum.other'), otherOnly, t('tax.sum.otherHint')] as const] : []),
    ...(gt0(thaiIn.toFixed())
      ? [[t('tax.report.thaiDividend'), thaiIn.toFixed(), t('tax.thai.includeHelp')] as const]
      : []),
    ...(gt0(m.assessable.gain)
      ? [
          [
            t('tax.sum.gain'),
            m.assessable.gain,
            t('tax.sum.gainHint', { section: data.raw.settings.gainSection }),
          ] as const,
        ]
      : []),
    ...(gt0(m.assessable.dividend)
      ? [[t('tax.sum.dividend'), m.assessable.dividend, t('tax.sum.dividendHint')] as const]
      : []),
    ...(gt0(m.assessable.interest)
      ? [[t('tax.sum.interest'), m.assessable.interest, t('tax.sum.interestHint')] as const]
      : []),
    [t('tax.sum.assessable'), m.assessable.total, t('tax.sum.assessableHint'), 'total'],
    [t('tax.sum.expenses'), `-${m.expenses}`, t('tax.sum.expensesHint'), 'sub'],
    [
      t('tax.sum.deductions'),
      `-${m.deductions}`,
      t('tax.sum.deductionsHint', { personal: thb(table.personalAllowance) }),
      'sub',
    ],
    [t('tax.sum.net'), m.netIncome, t('tax.sum.netHint'), 'total'],
    [t('tax.sum.tax'), m.tax, t('tax.sum.taxHint', { rate: pct(m.marginalRate, 0) }), 'total'],
    ...(gt0(m.ftc.credit) ? [[t('tax.sum.credit'), `-${m.ftc.credit}`, t('tax.sum.creditHint'), 'sub'] as const] : []),
    ...(gt0(th.includedCreditTHB)
      ? [[t('tax.report.thaiCredit'), `-${th.includedCreditTHB}`, '', 'sub'] as const]
      : []),
    ...(gt0(th.includedWhtTHB) ? [[t('tax.report.thaiWht'), `-${th.includedWhtTHB}`, '', 'sub'] as const] : []),
    ...(gt0(otherWht) ? [[t('tax.sum.wht'), `-${otherWht}`, t('tax.sum.whtHint'), 'sub'] as const] : []),
    [payable.lt(0) ? t('tax.sum.refundLine') : t('tax.sum.payLine'), payable.abs().toFixed(), '', 'result'],
  ];

  return (
    <Card
      id="tax-summary"
      className={cn('scroll-mt-24 space-y-4 border-l-4', payable.gt(0) ? 'border-l-negative' : 'border-l-positive')}
      data-testid="tax-summary"
    >
      <div className="space-y-1">
        <p className="flex flex-wrap items-center gap-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
          {t('tax.sum.kicker')}
          <span
            className="rounded-full bg-warn/20 px-2 py-0.5 tracking-normal text-foreground normal-case"
            data-testid="tax-estimate-badge"
          >
            {t('tax.sum.badge', { year })}
          </span>
        </p>
        <p className="text-2xl leading-snug font-semibold" data-testid="tax-headline" data-money>
          {headline}
        </p>
        {/* With nothing to compute the empty note below says it all. */}
        {!nothingYet && (
          <p className="text-sm text-muted-foreground" data-testid="tax-foreign-line">
            {foreign.gt(0)
              ? t('tax.sum.foreignIn', { v: thb(foreign.toFixed()), delta: thb(m.foreignDeltaTax) })
              : t('tax.sum.foreignNone')}
          </p>
        )}
      </div>

      {home && (
        <p className="rounded-lg bg-positive/10 p-3 text-sm" data-testid="tax-principal">
          {homeIncome.gt(0)
            ? t('tax.sum.homeMixed', {
                year,
                home: thb(home.remittedTHB),
                principal: thb(homePrincipal.toFixed()),
                income: thb(homeIncome.toFixed()),
              })
            : t('tax.sum.homeAllPrincipal', { year, home: thb(home.remittedTHB) })}
        </p>
      )}

      {nothingYet ? (
        <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{t('tax.sum.empty')}</p>
      ) : (
        // The answer stays short; how it is worked out is one tap away (user feedback: too much on one page).
        <details className="group rounded-lg border" data-testid="tax-how">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 text-sm font-medium text-primary [&::-webkit-details-marker]:hidden">
            {t('tax.sum.how')}
            <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <ol className="divide-y border-t" data-testid="tax-waterfall">
            {lines.map(([label, amount, hint, kind], i) => (
              <li
                key={i}
                className={cn(
                  'grid grid-cols-[1fr_auto] items-center gap-x-4 px-3 py-1.5',
                  kind === 'total' && 'bg-muted/50 font-medium',
                  kind === 'result' && 'bg-primary/10 text-base font-semibold',
                )}
              >
                <span className="flex items-center gap-1">
                  {label}
                  {hint && <InfoTip>{hint}</InfoTip>}
                </span>
                <span className="num text-right" data-testid={kind === 'result' ? 'tax-payable' : undefined}>
                  {thb(amount)}
                </span>
              </li>
            ))}
          </ol>
        </details>
      )}
      <AbroadSummary data={data} />
      <p className="text-xs text-muted-foreground">
        {t('tax.flags.filing', {
          paper: formatDate(filing.paper, locale),
          online: filing.online ? formatDate(filing.online, locale) : t('tax.flags.onlineUnknown'),
        })}
      </p>
    </Card>
  );
}
