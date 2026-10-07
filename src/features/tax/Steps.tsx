import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, Circle } from 'lucide-react';
import Decimal from 'decimal.js';
import { cn } from '@/lib/cn';
import { usePrefs } from '@/app/prefs';
import { formatDate } from '@/lib/formatDate';
import type { TaxYearResult } from '@/domain/tax/model';
import { YearForm } from './OverviewTab';
import { MovementSection } from './RemitTab';
import { CreditCard, DividendList } from './DividendsTab';
import { listedMovements, type TaxData } from './useTaxData';
import { InfoTip, Note, principalKind, thb, usd, yearLabel } from './ui';

interface StepProps {
  n: number;
  title: string;
  done: boolean;
  /** One line under the title: what is entered so far. */
  summary: string;
  /** Shown above the content when something needs fixing in this step. */
  alert?: ReactNode;
  /** What the step is about, behind an ⓘ next to the title (user feedback: too many paragraphs). */
  info?: ReactNode;
  testId: string;
  children: ReactNode;
}

/**
 * One numbered step. Open while it still needs input; a step that was done when the page opened is folded to its
 * summary line and opens on click.
 * A native <details>, so it works by keyboard and screen reader without extra code.
 */
function Step({ n, title, done, summary, alert, info, testId, children }: StepProps) {
  const { t } = useTranslation();
  const Icon = done ? CheckCircle2 : Circle;
  // Folded only if it was already done when the page opened; finishing a step must not close it under the user's
  // cursor (found in e2e: adding the first transfer hid the step). A problem in the step always opens it.
  const [open, setOpen] = useState(!done);
  return (
    <details
      id={testId}
      open={open || !!alert}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      className="group scroll-mt-40 rounded-card border bg-card shadow-sm"
      data-testid={testId}
    >
      <summary className="flex min-h-14 cursor-pointer list-none items-start gap-3 p-4 [&::-webkit-details-marker]:hidden">
        <span
          className={cn(
            'flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold',
            done ? 'bg-positive/15 text-positive' : 'bg-primary text-primary-foreground',
          )}
          aria-hidden
        >
          {done ? <Icon className="size-4" /> : n}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1 font-semibold">
            <span>
              {title}
              <span className="sr-only"> — {done ? t('tax.step.doneSr') : t('tax.step.todoSr')}</span>
            </span>
            {info && <InfoTip testId={`${testId}-info`}>{info}</InfoTip>}
          </span>
          <span className="block text-sm text-muted-foreground">{summary}</span>
        </span>
        <span className="shrink-0 text-xs text-primary underline group-open:hidden">{t('tax.step.edit')}</span>
      </summary>
      <div className="space-y-3 border-t p-4">
        {alert}
        {children}
      </div>
    </details>
  );
}

export function TaxSteps({ data, result }: { data: TaxData; result: TaxYearResult }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const { model } = data;
  const year = yearLabel(result.year, locale);
  const record = result.record;

  // ① the year's own facts
  const otherIncome = record.otherIncome.reduce((s, o) => s.plus(o.amount || 0), new Decimal(0));
  const yearDone = record.residentDays !== undefined;
  const yearSummary = yearDone
    ? t('tax.step.yearSummary', {
        days: record.residentDays,
        income: thb(otherIncome.toFixed()),
        deductions: record.deductions.length,
      })
    : t('tax.step.yearTodo');

  // ② money moved this year
  const listed = listedMovements(data);
  const thisYear = listed.filter((m) => m.date.startsWith(String(result.year)));
  const sumUSD = (kind: string) =>
    thisYear.filter((m) => m.kind === kind).reduce((s, m) => s.plus(m.amountUSD ?? 0), new Decimal(0));
  // Principal is estimated from purchases when nothing is recorded. What the documents can't tell is money brought
  // home, the thing that makes foreign income taxable (M9: the step is about that). It is done once the year has a
  // transfer home, or the user confirms there was none; an older record of any movement keeps it done as before.
  const estimated = model.principal.source === 'ESTIMATE';
  const broughtHome = thisYear.some((m) => m.kind === 'USD_TO_THB' && m.isRemittanceToThailand);
  const confirmedNone = data.raw.settings.noRemittanceYears.includes(result.year);
  const moneyDone = broughtHome || confirmedNone || data.raw.movements.length > 0;
  const blocking = model.allocation.warnings.filter((w) => w.kind === 'SHORTFALL' || w.kind === 'FX_MISSING');
  const p = model.principal;
  const kind = principalKind(p);
  const recordedUSD = new Decimal(p.totalUSD).minus(p.estimatedUSD).toFixed(2);
  const recordedTHB = new Decimal(p.totalTHB).minus(p.estimatedTHB).toFixed(2);
  const split = {
    usd: usd(p.totalUSD),
    thb: thb(p.totalTHB),
    recUsd: usd(recordedUSD),
    recThb: thb(recordedTHB),
    estUsd: usd(p.estimatedUSD),
    estThb: thb(p.estimatedTHB),
  };
  const hasPrincipal = new Decimal(p.totalUSD).gt(0);
  // The step's line says only what it asks about: money brought home this year (user feedback: the principal figures
  // were repeated three times on the page). Principal is explained inside the step.
  const moneySummary =
    confirmedNone && !broughtHome
      ? t('tax.step.noHome', { year })
      : moneyDone
        ? t('tax.step.homeThisYear', { year, home: usd(sumUSD('USD_TO_THB').toFixed()) })
        : t('tax.step.moneyTodo');

  // ③ dividends of the year (statement estimates and hand-entered)
  const divs = model.dividends.filter((d) => d.payDate.startsWith(String(result.year)));
  const divGross = divs.reduce((s, d) => s.plus(d.grossUSD), new Decimal(0));
  const fromStatement = divs.some((d) => d.source === 'STATEMENT');
  const latest = model.statementDividends.latest;
  const divDone = model.dividends.length > 0;
  const divSummary = divDone
    ? t(fromStatement ? 'tax.step.divSummaryStatement' : 'tax.step.divSummary', {
        v: usd(divGross.toFixed()),
        year,
        date: latest ? formatDate(latest.asOf, locale) : '',
      })
    : t('tax.step.divTodo');

  return (
    <section className="space-y-3" aria-labelledby="tax-steps-title">
      <h2 id="tax-steps-title" className="text-lg font-semibold">
        {t('tax.step.title', { year })}
      </h2>
      <Step
        n={1}
        title={t('tax.step.year')}
        done={yearDone}
        summary={yearSummary}
        testId="step-year"
        alert={!yearDone ? <Note tone="warn">{t('tax.flags.daysMissing')}</Note> : undefined}
      >
        <YearForm key={result.year} record={record} />
      </Step>
      <Step
        n={2}
        title={t('tax.step.money')}
        done={moneyDone}
        summary={moneySummary}
        info={t('tax.move.intro')}
        testId="step-money"
        alert={
          blocking.length > 0 ? (
            <Note tone="danger">
              {t(blocking.some((w) => w.kind === 'FX_MISSING') ? 'tax.flags.fxMissing' : 'tax.flags.shortfall')}
            </Note>
          ) : undefined
        }
      >
        <MovementSection
          data={data}
          year={result.year}
          broughtHome={broughtHome}
          principalNote={
            hasPrincipal ? (
              <p className="flex items-center gap-1 text-sm" data-testid="principal-estimate">
                <span>{t(`tax.step.principalShort${kind}`, split)}</span>
                {estimated && (
                  <InfoTip testId="principal-info">
                    {t(kind === 'Mixed' ? 'tax.step.estimateNoteMixed' : 'tax.step.estimateNote', split)}
                  </InfoTip>
                )}
              </p>
            ) : undefined
          }
        />
      </Step>
      <Step
        n={3}
        title={t('tax.step.dividends')}
        done={divDone}
        summary={divSummary}
        info={t('tax.div.intro')}
        testId="step-dividends"
      >
        <DividendList data={data} />
        <CreditCard result={result} />
      </Step>
    </section>
  );
}
