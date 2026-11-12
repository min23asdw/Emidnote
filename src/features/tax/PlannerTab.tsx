import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import Decimal from 'decimal.js';
import { Badge } from '@/components/ui/badge';
import { Card, CardTitle } from '@/components/ui/card';
import { usePrefs } from '@/app/prefs';
import { cn } from '@/lib/cn';
import { taxTable } from '@/domain/tax/brackets';
import { dividendCoveredByCredit, planScenarios, type FillYear, type Scenario } from '@/domain/tax/optimizer';
import type { TaxYearResult } from '@/domain/tax/model';
import { listedMovements, type TaxData } from './useTaxData';
import { Field, InfoTip, Note, pct, Select, thb, yearLabel } from './ui';
import { abroadUSD, defaultFx, Legend, SplitBar } from './AbroadSplit';

const DEC = /^\d*(\.\d*)?$/;
/** A complete number: what DEC lets through while typing ("", ".", "5.") is not. */
const NUM = /^\d+(\.\d+)?$/;

/**
 * "Planner" (spec §7.5), written to be read top to bottom: what is still abroad, one question (how much do you want
 * to bring home?), the answer, then the other options, each explaining itself.
 */
export function PlannerTab({ data, result }: { data: TaxData; result: TaxYearResult }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const { model } = data;
  const [target, setTarget] = useState('');
  const [fx, setFx] = useState(() => defaultFx(data));
  // No rate to borrow (no remittance or trade yet): ask for it next to the amount, not inside "more settings".
  const [fxUpFront] = useState(() => defaultFx(data) === '');
  const [span, setSpan] = useState(3);
  const [needNow, setNeedNow] = useState('');

  const { exemptUSD, incomeUSD } = useMemo(() => abroadUSD(data), [data]);
  const fxOk = NUM.test(fx) && new Decimal(fx).gt(0);
  const exemptTHB = fxOk ? new Decimal(exemptUSD).mul(fx) : null;
  const incomeTHB = fxOk ? new Decimal(incomeUSD).mul(fx) : null;
  const totalTHB = exemptTHB && incomeTHB ? exemptTHB.plus(incomeTHB) : null;

  const years: FillYear[] = useMemo(
    () =>
      Array.from({ length: span }, (_, i) => {
        const year = result.year + i;
        // Later years: that year's own facts if entered, else the same base as the first year.
        const own = model.years.find(
          (y) => y.year === year && (y.record.otherIncome.length > 0 || y.record.deductions.length > 0),
        );
        return {
          year,
          base: (own ?? (i === 0 ? result : null))?.planBase ?? result.baseNet,
          brackets: taxTable(year).table.brackets,
        };
      }),
    [span, result, model.years],
  );
  const ready = NUM.test(target) && new Decimal(target).gt(0) && fxOk;
  const plan = useMemo(
    () =>
      ready
        ? planScenarios({
            years,
            targetTHB: target,
            fx,
            needNowTHB: NUM.test(needNow) ? needNow : '0',
            exemptUSD,
            incomeUSD,
            recentIncomeUSD: model.recentIncomeUSD[result.year] ?? '0',
          })
        : null,
    [ready, years, target, fx, needNow, exemptUSD, incomeUSD, model, result.year],
  );
  const best = plan?.scenarios.find((s) => s.id === plan.recommended) ?? null;
  const others = plan?.scenarios.filter((s) => s.id !== plan.recommended && !s.simulated) ?? [];
  const uncertain = plan?.scenarios.filter((s) => s.simulated) ?? [];

  const fxInput = (
    <Field
      className={fxUpFront ? 'w-full max-w-xs' : undefined}
      label={t('tax.plan.fx')}
      hint={t(fxUpFront ? 'tax.plan.fxHintNone' : 'tax.plan.fxHint')}
      inputMode="decimal"
      value={fx}
      onChange={(e) => DEC.test(e.target.value) && setFx(e.target.value)}
      data-testid="plan-fx"
    />
  );

  return (
    <div className="space-y-4">
      {/* The split itself is in the summary above (user feedback: shown twice); here only what blocks it. */}
      {(totalTHB === null || totalTHB.isZero()) && (
        <Card className="space-y-3" data-testid="plan-abroad">
          <CardTitle>{t('tax.plan.abroadTitle')}</CardTitle>
          {totalTHB === null ? (
            <Note tone="warn">{t('tax.plan.fxMissing')}</Note>
          ) : totalTHB.isZero() ? (
            <Note>{t(listedMovements(data).length > 0 ? 'tax.plan.abroadSpent' : 'tax.plan.abroadEmpty')}</Note>
          ) : (
            <>
              <SplitBar exempt={exemptTHB!} taxable={incomeTHB!} />
              <div className="grid gap-2 sm:grid-cols-2">
                <Legend
                  tone="exempt"
                  label={t('tax.plan.abroadExempt')}
                  sub={t('tax.plan.abroadExemptSub')}
                  value={exemptTHB!}
                />
                <Legend
                  tone="taxable"
                  label={t('tax.plan.abroadIncome')}
                  sub={t('tax.plan.abroadIncomeSub')}
                  value={incomeTHB!}
                />
              </div>
              <p className="text-xs text-muted-foreground">{t('tax.plan.abroadNote', { fx })}</p>
            </>
          )}
        </Card>
      )}

      <Card className="space-y-3">
        <CardTitle>{t('tax.plan.ask')}</CardTitle>
        <div className="flex flex-wrap items-start gap-3">
          <div className="w-full max-w-xs">
            <Field
              label={t('tax.plan.target')}
              inputMode="decimal"
              value={target}
              onChange={(e) => DEC.test(e.target.value) && setTarget(e.target.value)}
              data-testid="plan-target"
            />
            {totalTHB && totalTHB.gt(0) && (
              <button
                type="button"
                className="mt-1 min-h-11 text-sm text-primary underline"
                onClick={() => setTarget(totalTHB.toFixed(2))}
                data-testid="plan-all"
              >
                {t('tax.plan.all', { v: thb(totalTHB.toFixed()) })}
              </button>
            )}
          </div>
          {fxUpFront && fxInput}
        </div>
        <details className="rounded-lg border p-3">
          <summary className="cursor-pointer text-sm font-medium">{t('tax.plan.more')}</summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            {!fxUpFront && fxInput}
            <Select
              label={t('tax.plan.span')}
              value={span}
              onChange={(e) => setSpan(Number(e.target.value))}
              data-testid="plan-span"
            >
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {t('tax.plan.years', { count: n })}
                </option>
              ))}
            </Select>
            <Field
              label={t('tax.plan.needNow')}
              hint={t('tax.plan.needNowHint')}
              inputMode="decimal"
              value={needNow}
              onChange={(e) => DEC.test(e.target.value) && setNeedNow(e.target.value)}
            />
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            {t('tax.plan.baseInfo', { year: yearLabel(result.year, locale), v: thb(result.planBase) })}
          </p>
        </details>
        <PlanBase result={result} />
      </Card>

      {plan && (
        <div className="space-y-4" data-testid="plan-result">
          {new Decimal(plan.shortTHB).gt(0) && (
            <Note tone="warn">{t('tax.plan.short', { have: thb(plan.remitTHB), v: thb(plan.shortTHB) })}</Note>
          )}
          {best ? <Answer best={best} locale={locale} /> : <Note testId="plan-nothing">{t('tax.plan.nothing')}</Note>}
          {others.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-muted-foreground">{t('tax.plan.othersTitle')}</h3>
              {others.map((s) => (
                <Option key={s.id} s={s} best={best} />
              ))}
            </section>
          )}
          {uncertain.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-muted-foreground">{t('tax.plan.uncertainTitle')}</h3>
              {uncertain.map((s) => (
                <Option key={s.id} s={s} best={best} />
              ))}
            </section>
          )}
        </div>
      )}

      {/* Background to the answer, one tap away (user feedback: three notes under every plan). */}
      <p className="flex items-center gap-1 text-sm text-muted-foreground">
        <span>{t('tax.plan.notesShort')}</span>
        <InfoTip testId="plan-notes">
          <span className="block">
            {dividendCoveredByCredit(result.planBase, taxTable(result.year).table.brackets)
              ? t('tax.plan.divCovered')
              : t('tax.plan.divNotCovered')}
          </span>
          <span className="block">{t('tax.plan.atm')}</span>
          <span className="block">{t('tax.plan.assume')}</span>
        </InfoTip>
      </p>
    </div>
  );
}

/** The recommendation as a sentence, with what part is income and, when spreading wins, how much per year. */
function Answer({ best, locale }: { best: Scenario; locale: 'th' | 'en' }) {
  const { t } = useTranslation();
  const exempt = new Decimal(best.remittedTHB).minus(best.taxableTHB);
  return (
    <Card className="space-y-3 border-2 border-positive/60" data-testid="plan-answer">
      <div className="flex flex-wrap items-center gap-2">
        <CardTitle>{t('tax.plan.answerTitle')}</CardTitle>
        <Badge tone="positive">{t('tax.plan.recommended')}</Badge>
      </div>
      <p className="text-lg" data-testid="plan-answer-text">
        {t('tax.plan.answer', { remit: thb(best.remittedTHB), tax: thb(best.taxTHB), cash: thb(best.netCashTHB) })}
      </p>
      <p className="text-sm">
        <span className="font-medium">{t('tax.plan.how', { name: t(`tax.scenario.${best.id}`) })}</span>{' '}
        {t(`tax.scenarioInfo.${best.id}`)}
      </p>
      <SplitBar exempt={exempt} taxable={new Decimal(best.taxableTHB)} />
      <p className="text-sm text-muted-foreground">
        {t('tax.plan.parts', {
          exempt: thb(exempt.toFixed()),
          taxable: thb(best.taxableTHB),
          rate: pct(best.effectiveRate),
        })}
      </p>
      {best.perYear && (
        <>
          <h3 className="pt-1 text-sm font-semibold">{t('tax.plan.perYearTitle')}</h3>
          <PerYear years={best.perYear} locale={locale} />
          <p className="text-xs text-muted-foreground">{t('tax.plan.perYearNote')}</p>
        </>
      )}
    </Card>
  );
}

/** One alternative: what it means in a line, and what it costs next to the recommendation. */
function Option({ s, best }: { s: Scenario; best: Scenario | null }) {
  const { t } = useTranslation();
  const diff = best ? new Decimal(s.taxTHB).minus(best.taxTHB) : null;
  const compare =
    s.id === 'DONT_REMIT'
      ? t('tax.plan.dontRemitCost')
      : !diff
        ? null
        : diff.gt(0)
          ? t('tax.plan.vsMore', { v: thb(diff.toFixed()) })
          : diff.lt(0)
            ? t('tax.plan.vsLess', { v: thb(diff.abs().toFixed()) })
            : t('tax.plan.vsSame');
  return (
    <div className="grid gap-2 rounded-xl border bg-card p-3 sm:grid-cols-[1fr_auto]" data-testid={`plan-${s.id}`}>
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-1 font-medium">
          {t(`tax.scenario.${s.id}`)}
          {s.simulated && <Badge className="bg-orange-700 text-white">{t('tax.plan.simulated')}</Badge>}
        </div>
        <p className="text-sm text-muted-foreground">{t(`tax.scenarioInfo.${s.id}`)}</p>
      </div>
      <div className="text-left sm:text-right">
        <div className="text-xs text-muted-foreground">{t('tax.plan.taxLabel')}</div>
        <div className="num text-lg font-semibold">{thb(s.taxTHB)}</div>
        {compare && <div className="text-xs text-muted-foreground">{compare}</div>}
      </div>
    </div>
  );
}

/**
 * What the plan is stacked on, in view rather than folded away (user feedback: "bringing it all home is still 0 tax"
 * looked like the salary was ignored, when no salary had been entered). Warns when the year has no other income.
 */
function PlanBase({ result }: { result: TaxYearResult }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const year = yearLabel(result.year, locale);
  const other = result.record.otherIncome.reduce((s, o) => s.plus(o.amount || 0), new Decimal(0));
  if (other.isZero())
    return (
      <Note tone="warn" testId="plan-no-other">
        {t('tax.plan.noOther', { year })}{' '}
        <Link to="/tax#step-year" className="font-medium underline">
          {t('tax.plan.noOtherLink')}
        </Link>
      </Note>
    );
  return (
    <p className="text-sm text-muted-foreground" data-testid="plan-base">
      {t('tax.plan.baseShown', { year, income: thb(other.toFixed()), net: thb(result.planBase) })}
    </p>
  );
}

/**
 * One card per year instead of a four-column table (user feedback: on a phone the table scrolled sideways and cut
 * off the year and the bracket). A bar shows each year's share, so the spread reads at a glance.
 */
function PerYear({ years, locale }: { years: NonNullable<Scenario['perYear']>; locale: 'th' | 'en' }) {
  const { t } = useTranslation();
  const max = years.reduce((m, y) => Decimal.max(m, y.amount), new Decimal(0));
  const total = years.reduce((s, y) => s.plus(y.amount), new Decimal(0));
  const totalTax = years.reduce((s, y) => s.plus(y.deltaTax), new Decimal(0));
  return (
    <div className="space-y-2" data-testid="plan-spread">
      <ol className="space-y-2">
        {years.map((y) => {
          const used = new Decimal(y.amount).gt(0);
          const width = max.gt(0) ? new Decimal(y.amount).div(max).mul(100).toFixed(1) : '0';
          return (
            <li
              key={y.year}
              className={cn('rounded-lg border p-3', used ? 'bg-card' : 'bg-muted/40 text-muted-foreground')}
              data-testid={`plan-year-${y.year}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">{t('tax.plan.perYearYear', { year: yearLabel(y.year, locale) })}</span>
                {used && <Badge>{t('tax.plan.perYearBracket', { rate: pct(y.marginalRate, 0) })}</Badge>}
              </div>
              {used ? (
                <>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                    <div className="h-full rounded-full bg-warn" style={{ width: `${width}%` }} />
                  </div>
                  <dl className="mt-2 grid grid-cols-2 gap-2 text-sm">
                    <div>
                      <dt className="text-xs text-muted-foreground">{t('tax.plan.perYearIncome')}</dt>
                      <dd className="num font-semibold">{thb(y.amount)}</dd>
                    </div>
                    <div className="text-right">
                      <dt className="text-xs text-muted-foreground">{t('tax.plan.taxLabel')}</dt>
                      <dd className="num font-semibold">{thb(y.deltaTax)}</dd>
                    </div>
                  </dl>
                </>
              ) : (
                <p className="mt-1 text-sm">{t('tax.plan.perYearNone')}</p>
              )}
            </li>
          );
        })}
      </ol>
      <p className="flex justify-between gap-2 px-1 text-sm font-semibold" data-testid="plan-spread-total">
        <span>{t('tax.plan.perYearTotal', { v: thb(total.toFixed()) })}</span>
        <span className="num">{t('tax.plan.perYearTotalTax', { v: thb(totalTax.toFixed()) })}</span>
      </p>
    </div>
  );
}
