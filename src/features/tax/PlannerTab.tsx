import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Decimal from 'decimal.js';
import { Badge } from '@/components/ui/badge';
import { Card, CardTitle } from '@/components/ui/card';
import { usePrefs } from '@/app/prefs';
import { cn } from '@/lib/cn';
import { taxTable } from '@/domain/tax/brackets';
import { dividendCoveredByCredit, planScenarios, type FillYear, type Scenario } from '@/domain/tax/optimizer';
import type { TaxYearResult } from '@/domain/tax/model';
import type { TaxData } from './useTaxData';
import { Field, Note, pct, Select, SimpleTable, thb, yearLabel } from './ui';

const DEC = /^\d*(\.\d*)?$/;
/** A complete number: what DEC lets through while typing ("", ".", "5.") is not. */
const NUM = /^\d+(\.\d+)?$/;

/** The latest rate the user actually saw: last remittance, else the last offshore trade. */
function defaultFx(data: TaxData): string {
  const a = [...data.model.allocation.allocations].reverse().find((x) => new Decimal(x.fx).gt(0));
  if (a) return new Decimal(a.fx).toFixed(2);
  const last = [...data.raw.transactions]
    .filter((t) => t.market === 'OFFSHORE' && t.impliedFx && !t.excludedReason)
    .sort((x, y) => x.tradeDate.localeCompare(y.tradeDate))
    .pop();
  return last?.impliedFx ? new Decimal(last.impliedFx).toFixed(2) : '';
}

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

  const { exemptUSD, incomeUSD } = useMemo(() => {
    const b = model.balances;
    return {
      exemptUSD: new Decimal(b.PRE2024).plus(b.PRINCIPAL).toFixed(),
      incomeUSD: new Decimal(b.GAIN).plus(b.DIV).plus(b.INTEREST).toFixed(),
    };
  }, [model.balances]);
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
            recentIncomeUSD: model.recentIncomeUSD(result.year),
            unrealizedLossTHB: model.unrealizedLossTHB,
          })
        : null,
    [ready, years, target, fx, needNow, exemptUSD, incomeUSD, model, result.year],
  );
  const best = plan?.scenarios.find((s) => s.id === plan.recommended) ?? null;
  const others = plan?.scenarios.filter((s) => s.id !== plan.recommended && !s.simulated && !s.needsNetting) ?? [];
  const uncertain = plan?.scenarios.filter((s) => s.simulated || s.needsNetting) ?? [];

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
      <Card className="space-y-3" data-testid="plan-abroad">
        <CardTitle>{t('tax.plan.abroadTitle')}</CardTitle>
        {totalTHB === null ? (
          <Note tone="warn">{t('tax.plan.fxMissing')}</Note>
        ) : totalTHB.isZero() ? (
          <Note>{t(data.raw.movements.length > 0 ? 'tax.plan.abroadSpent' : 'tax.plan.abroadEmpty')}</Note>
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

      <Note>
        {dividendCoveredByCredit(result.planBase, taxTable(result.year).table.brackets)
          ? t('tax.plan.divCovered')
          : t('tax.plan.divNotCovered')}
      </Note>
      <Note tone="warn">{t('tax.plan.atm')}</Note>
      <p className="text-xs text-muted-foreground">{t('tax.plan.assume')}</p>
    </div>
  );
}

/** Two-part bar: green = not income, amber = income. Labels sit beside it, so colour is never the only cue. */
function SplitBar({ exempt, taxable }: { exempt: Decimal; taxable: Decimal }) {
  const total = exempt.plus(taxable);
  const share = total.gt(0) ? exempt.div(total).mul(100).toNumber() : 0;
  return (
    <div className="flex h-4 overflow-hidden rounded-full bg-muted" aria-hidden>
      <div className="bg-positive" style={{ width: `${share}%` }} />
      <div className="bg-warn" style={{ width: `${100 - share}%` }} />
    </div>
  );
}

function Legend({
  tone,
  label,
  sub,
  value,
}: {
  tone: 'exempt' | 'taxable';
  label: string;
  sub: string;
  value: Decimal;
}) {
  return (
    <div className="flex items-start gap-2 rounded-lg border bg-background p-3">
      <span
        className={cn('mt-1.5 size-3 shrink-0 rounded-full', tone === 'exempt' ? 'bg-positive' : 'bg-warn')}
        aria-hidden
      />
      <div className="min-w-0">
        <div className="text-sm">{label}</div>
        <div className="num text-lg font-semibold">{thb(value.toFixed())}</div>
        <div className="text-xs text-muted-foreground">{sub}</div>
      </div>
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
          <SimpleTable
            testId="plan-spread"
            head={[t('tax.year'), t('tax.plan.perYearIncome'), t('tax.plan.taxLabel'), t('tax.plan.perYearRate')]}
            rows={best.perYear.map((y) => [
              yearLabel(y.year, locale),
              thb(y.amount),
              thb(y.deltaTax),
              pct(y.marginalRate, 0),
            ])}
          />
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
          {s.needsNetting && <Badge tone="warn">{t('tax.plan.netting')}</Badge>}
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
