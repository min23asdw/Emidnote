import { ThaiDividendSection } from './ThaiDividends';
import { useEffect, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { ArrowRight, CheckCircle2, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import Decimal from 'decimal.js';
import { cn } from '@/lib/cn';
import { usePrefs } from '@/app/prefs';
import { formatDate } from '@/lib/formatDate';
import type { TaxYearResult } from '@/domain/tax/model';
import { YearForm } from './YearForm';
import { MovementSection } from './RemitTab';
import { CreditCard, DividendList } from './DividendsTab';
import { listedMovements, type TaxData } from './useTaxData';
import { InfoTip, Note, otherIncomeTotal, principalKind, thb, usd, yearLabel } from './ui';

type StepId = 'step-year' | 'step-money' | 'step-dividends';
const ORDER: StepId[] = ['step-year', 'step-money', 'step-dividends'];
/** Anchor of the Thai dividend card (inside the dividends step); the notice in the tax page links to it. */
const THAI_DIV_ID = 'thai-dividends';

interface StepProps {
  n: number;
  title: string;
  done: boolean;
  /** One line under the title: what is entered so far. */
  summary: string;
  /** Shown under the summary, even while folded, when something needs fixing in this step. */
  alert?: ReactNode;
  /** What the step is about, behind an ⓘ next to the title (user feedback: too many paragraphs). */
  info?: ReactNode;
  testId: StepId;
  open: boolean;
  onOpen(open: boolean): void;
  /** The button at the foot of the step: on to the next one, or back up to the answer after the last. */
  next: { label: string; go(): void };
  children: ReactNode;
}

/**
 * One numbered step of an accordion where only one step is open at a time (user feedback: three open steps made a
 * page too long to follow). A native <details>, so it works by keyboard and screen reader without extra code.
 */
function Step({ n, title, done, summary, alert, info, testId, open, onOpen, next, children }: StepProps) {
  const { t } = useTranslation();
  return (
    <details
      id={testId}
      open={open}
      onToggle={(e) => {
        if (e.currentTarget.open !== open) onOpen(e.currentTarget.open);
      }}
      className={cn(
        'group scroll-mt-32 rounded-card border bg-card shadow-sm transition-shadow',
        open && 'border-primary/40 shadow-md',
      )}
      data-testid={testId}
    >
      <summary className="flex min-h-16 cursor-pointer list-none items-start gap-3 p-4 [&::-webkit-details-marker]:hidden">
        <span
          className={cn(
            'mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold',
            done ? 'bg-positive/15 text-positive' : 'bg-primary text-primary-foreground',
          )}
          aria-hidden
        >
          {done ? <CheckCircle2 className="size-5" /> : n}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1 text-base font-semibold">
            <span>
              {title}
              <span className="sr-only"> — {done ? t('tax.step.doneSr') : t('tax.step.todoSr')}</span>
            </span>
            {info && <InfoTip testId={`${testId}-info`}>{info}</InfoTip>}
          </span>
          <span className="block text-sm text-muted-foreground">{summary}</span>
          {alert && !open && <span className="mt-2 block">{alert}</span>}
        </span>
        <ChevronDown
          className="mt-1 size-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
          aria-hidden
        />
      </summary>
      <div className="space-y-4 border-t p-4">
        {alert}
        {children}
        <div className="flex justify-end border-t pt-4">
          <Button variant="secondary" onClick={next.go} data-testid={`${testId}-next`}>
            {next.label}
            <ArrowRight className="size-4" aria-hidden />
          </Button>
        </div>
      </div>
    </details>
  );
}

/** "2 of 3 done" with one bar segment per step. */
function Progress({ done }: { done: boolean[] }) {
  const { t } = useTranslation();
  const count = done.filter(Boolean).length;
  return (
    <div className="space-y-1.5" data-testid="tax-steps-progress">
      <p className="text-sm text-muted-foreground">{t('tax.step.progress', { done: count, total: done.length })}</p>
      <div className="grid grid-cols-3 gap-1.5" aria-hidden>
        {done.map((d, i) => (
          <span key={i} className={cn('h-1.5 rounded-full', d ? 'bg-positive' : 'bg-muted')} />
        ))}
      </div>
    </div>
  );
}

/**
 * Scrolls to a section so it stops just under the sticky header. The header's height is read here, when a link is
 * pressed, not published as a CSS variable at load: a variable on :root restyles the whole document, and reading the
 * height at start-up forces a layout before the first paint.
 */
const scrollTo = (id: string) =>
  requestAnimationFrame(() => {
    const el = document.getElementById(id);
    if (!el) return;
    const header = document.querySelector('header.sticky')?.getBoundingClientRect().height ?? 0;
    const top = el.getBoundingClientRect().top + window.scrollY - header - 12;
    window.scrollTo({
      top: Math.max(0, top),
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  });

export function TaxSteps({ data, result }: { data: TaxData; result: TaxYearResult }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const { model } = data;
  const year = yearLabel(result.year, locale);
  const record = result.record;

  // ① the year's own facts
  const otherIncome = otherIncomeTotal(record);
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

  const done = [yearDone, moneyDone, divDone];
  // Opens on the first step still waiting for input, chosen once: finishing a step must not fold it under the
  // user's cursor (found in e2e: typing the days closed step 1).
  const { hash, key } = useLocation();
  // #thai-dividends is a place inside the dividends step: open that step, then scroll to the Thai dividend card.
  const target = hash.slice(1);
  const linked: StepId | undefined = target === THAI_DIV_ID ? 'step-dividends' : ORDER.find((id) => id === target);
  const [shown, setShown] = useState<StepId | null>(() => linked ?? ORDER[done.indexOf(false)] ?? null);
  // A link to a step (the dividend banner's /tax#step-dividends, the notice in the sales tab) opens that one, also
  // when the page is already open. Keyed on the navigation, not the hash: the same link pressed again (or after the
  // user folded the step) is a new navigation with an unchanged hash and must still open and scroll to it.
  const [seenKey, setSeenKey] = useState(key);
  if (key !== seenKey) {
    setSeenKey(key);
    if (linked) setShown(linked);
  }
  // After the commit: the step that was open has folded and the linked one has opened, so the position is final.
  // (The browser's own jump for a plain #hash link runs before that and lands in the old layout.)
  useEffect(() => {
    if (linked) scrollTo(target);
  }, [key, linked, target]);
  const toggle = (id: StepId) => (open: boolean) => setShown((cur) => (open ? id : cur === id ? null : cur));
  const titles = [t('tax.step.year'), t('tax.step.money'), t('tax.step.dividends')] as const;
  const nextOf = (i: number) =>
    i < ORDER.length - 1
      ? {
          label: t('tax.step.next', { step: titles[i + 1] }),
          go: () => {
            const id = ORDER[i + 1]!;
            setShown(id);
            scrollTo(id);
          },
        }
      : {
          label: t('tax.step.toSummary'),
          go: () => {
            setShown(null);
            scrollTo('tax-summary');
          },
        };
  const common = (i: number) => ({ open: shown === ORDER[i], onOpen: toggle(ORDER[i]!), next: nextOf(i) });

  return (
    <section className="space-y-3" aria-labelledby="tax-steps-title">
      <div className="space-y-2">
        <h2 id="tax-steps-title" className="text-lg font-semibold">
          {t('tax.step.title', { year })}
        </h2>
        <Progress done={done} />
      </div>
      <Step
        n={1}
        title={titles[0]}
        done={yearDone}
        summary={yearSummary}
        testId="step-year"
        alert={!yearDone ? <Note tone="warn">{t('tax.flags.daysMissing')}</Note> : undefined}
        {...common(0)}
      >
        <YearForm key={result.year} record={record} />
      </Step>
      <Step
        n={2}
        title={titles[1]}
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
        {...common(1)}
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
        title={titles[2]}
        done={divDone}
        summary={divSummary}
        info={t('tax.div.intro')}
        testId="step-dividends"
        {...common(2)}
      >
        <DividendList data={data} />
        <CreditCard result={result} />
        <ThaiDividendSection data={data} result={result} />
      </Step>
    </section>
  );
}
