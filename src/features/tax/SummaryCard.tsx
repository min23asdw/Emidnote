import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import Decimal from 'decimal.js';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/cn';
import { usePrefs } from '@/app/prefs';
import { formatDate } from '@/lib/formatDate';
import { taxTable } from '@/domain/tax/brackets';
import type { TaxYearResult } from '@/domain/tax/model';
import type { TaxData } from './useTaxData';
import { principalKind } from './ui';
import { pct, thb, usd, yearLabel } from './ui';

const gt0 = (v: string) => new Decimal(v).gt(0);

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
  const foreign = new Decimal(m.assessable.total).minus(m.assessable.other);
  const abroadUSD = new Decimal(data.model.balances.GAIN)
    .plus(data.model.balances.DIV)
    .plus(data.model.balances.INTEREST);
  const filing = taxTable(result.year).table.filing;
  // Principal in plain words (user feedback): what came home this year and how much of it was your own money, and
  // how much principal is still abroad to bring home tax-free. THB of what is left uses the rates it was sent at.
  const { principal } = data.model;
  const sentUSD = new Decimal(principal.totalUSD);
  const leftUSD = new Decimal(data.model.balances.PRINCIPAL).plus(data.model.balances.PRE2024);
  const leftTHB = sentUSD.gt(0) ? leftUSD.mul(principal.totalTHB).div(sentUSD) : new Decimal(0);
  const home = result.foreign;
  const homePrincipal = home ? new Decimal(home.principalTHB).plus(home.pre2024THB) : new Decimal(0);
  const homeIncome = home ? new Decimal(home.remittedTHB).minus(homePrincipal) : new Decimal(0);
  const nothingYet = !gt0(m.assessable.total);

  const headline = payable.gt(0)
    ? t('tax.sum.pay', { year, v: thb(payable.toFixed()) })
    : payable.lt(0)
      ? t('tax.sum.refund', { year, v: thb(payable.abs().toFixed()) })
      : t('tax.sum.none', { year });

  // [label, amount, explanation, emphasis]; zero-value income lines are left out to keep it short.
  const lines: [string, string, string, ('sub' | 'total' | 'result')?][] = [
    ...(gt0(m.assessable.other)
      ? [[t('tax.sum.other'), m.assessable.other, t('tax.sum.otherHint')] as [string, string, string]]
      : []),
    ...(gt0(m.assessable.gain)
      ? [
          [t('tax.sum.gain'), m.assessable.gain, t('tax.sum.gainHint', { section: data.raw.settings.gainSection })] as [
            string,
            string,
            string,
          ],
        ]
      : []),
    ...(gt0(m.assessable.dividend)
      ? [[t('tax.sum.dividend'), m.assessable.dividend, t('tax.sum.dividendHint')] as [string, string, string]]
      : []),
    ...(gt0(m.assessable.interest)
      ? [[t('tax.sum.interest'), m.assessable.interest, t('tax.sum.interestHint')] as [string, string, string]]
      : []),
    [t('tax.sum.assessable'), m.assessable.total, t('tax.sum.assessableHint'), 'total'],
    [t('tax.sum.expenses'), `-${m.expenses}`, t('tax.sum.expensesHint'), 'sub'],
    [
      t('tax.sum.deductions'),
      `-${m.deductions}`,
      t('tax.sum.deductionsHint', { personal: thb(taxTable(result.year).table.personalAllowance) }),
      'sub',
    ],
    [t('tax.sum.net'), m.netIncome, t('tax.sum.netHint'), 'total'],
    [t('tax.sum.tax'), m.tax, t('tax.sum.taxHint', { rate: pct(m.marginalRate, 0) }), 'total'],
    ...(gt0(m.ftc.credit)
      ? [[t('tax.sum.credit'), `-${m.ftc.credit}`, t('tax.sum.creditHint'), 'sub'] as [string, string, string, 'sub']]
      : []),
    ...(gt0(m.whtPaid)
      ? [[t('tax.sum.wht'), `-${m.whtPaid}`, t('tax.sum.whtHint'), 'sub'] as [string, string, string, 'sub']]
      : []),
    [payable.lt(0) ? t('tax.sum.refundLine') : t('tax.sum.payLine'), payable.abs().toFixed(), '', 'result'],
  ];

  return (
    <Card id="tax-summary" className="space-y-4" data-testid="tax-summary">
      <div className="space-y-1">
        <p className="text-xl font-semibold" data-testid="tax-headline" data-money>
          {headline}
        </p>
        <p className="text-sm text-muted-foreground" data-testid="tax-foreign-line">
          {foreign.gt(0)
            ? t('tax.sum.foreignIn', { v: thb(foreign.toFixed()), delta: thb(m.foreignDeltaTax) })
            : t('tax.sum.foreignNone')}
          {abroadUSD.gt(0) && (
            <>
              {' '}
              {t('tax.sum.abroad', { v: usd(abroadUSD.toFixed()) })}{' '}
              <Link to="/tax?tool=planner#tools" className="text-primary underline">
                {t('tax.sum.planLink')}
              </Link>
            </>
          )}
        </p>
      </div>

      {(sentUSD.gt(0) || home) && (
        <div className="space-y-1 rounded-lg bg-positive/10 p-3 text-sm" data-testid="tax-principal">
          {home && (
            <p>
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
          {sentUSD.gt(0) && (
            <p>
              {t(`tax.sum.principal${principalKind(principal)}`, {
                sent: thb(principal.totalTHB),
                recorded: thb(new Decimal(principal.totalTHB).minus(principal.estimatedTHB).toFixed(2)),
                estimated: thb(principal.estimatedTHB),
                left: thb(leftTHB.toFixed(2)),
              })}
            </p>
          )}
          <p className="text-xs text-muted-foreground">{t('tax.sum.principalCaveat')}</p>
        </div>
      )}

      {nothingYet ? (
        <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{t('tax.sum.empty')}</p>
      ) : (
        <ol className="divide-y rounded-lg border" data-testid="tax-waterfall">
          {lines.map(([label, amount, hint, kind], i) => (
            <li
              key={i}
              className={cn(
                'grid grid-cols-[1fr_auto] gap-x-4 px-3 py-2',
                kind === 'total' && 'bg-muted/50 font-medium',
                kind === 'result' && 'bg-primary/10 text-base font-semibold',
              )}
            >
              <span>{label}</span>
              <span className="num text-right" data-testid={kind === 'result' ? 'tax-payable' : undefined}>
                {thb(amount)}
              </span>
              {hint && <span className="col-span-2 text-xs font-normal text-muted-foreground">{hint}</span>}
            </li>
          ))}
        </ol>
      )}
      <p className="text-xs text-muted-foreground">
        {t('tax.flags.filing', {
          paper: formatDate(filing.paper, locale),
          online: filing.online ? formatDate(filing.online, locale) : t('tax.flags.onlineUnknown'),
        })}
      </p>
    </Card>
  );
}
