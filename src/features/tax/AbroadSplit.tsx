import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import Decimal from 'decimal.js';
import { cn } from '@/lib/cn';
import type { TaxData } from './useTaxData';
import { thb, TitleInfo } from './ui';

/** The latest rate the user actually saw: last remittance, else the last offshore trade. */
export function defaultFx(data: TaxData): string {
  const a = [...data.model.allocation.allocations].reverse().find((x) => new Decimal(x.fx).gt(0));
  if (a) return new Decimal(a.fx).toFixed(2);
  return data.model.lastTradeFx ? new Decimal(data.model.lastTradeFx).toFixed(2) : '';
}

/** What is still abroad in USD: principal (not income when brought home) and income (taxable when brought home). */
export function abroadUSD(data: TaxData): { exemptUSD: string; incomeUSD: string } {
  const b = data.model.balances;
  return {
    exemptUSD: new Decimal(b.PRE2024).plus(b.PRINCIPAL).toFixed(),
    incomeUSD: new Decimal(b.GAIN).plus(b.DIV).plus(b.INTEREST).toFixed(),
  };
}

/** Two-part bar: green = not income, amber = income. Labels sit beside it, so colour is never the only cue. */
export function SplitBar({ exempt, taxable }: { exempt: Decimal; taxable: Decimal }) {
  const total = exempt.plus(taxable);
  const share = total.gt(0) ? exempt.div(total).mul(100).toNumber() : 0;
  return (
    <div className="flex h-4 overflow-hidden rounded-full bg-muted" aria-hidden>
      <div className="bg-positive" style={{ width: `${share}%` }} />
      <div className="bg-warn" style={{ width: `${100 - share}%` }} />
    </div>
  );
}

export function Legend({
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

/**
 * The summary's second answer (user feedback: "ใช้งานง่าย เข้าใจง่าย"): of the money still abroad, how much can come
 * home tax-free and how much would count as income. It used to sit at the foot of the planner tool.
 */
export function AbroadSummary({ data }: { data: TaxData }) {
  const { t } = useTranslation();
  const fx = defaultFx(data);
  if (!fx) return null;
  const { exemptUSD, incomeUSD } = abroadUSD(data);
  const exempt = new Decimal(exemptUSD).mul(fx);
  const income = new Decimal(incomeUSD).mul(fx);
  if (exempt.plus(income).lte(0)) return null;
  return (
    <div className="space-y-2" data-testid="tax-abroad">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <TitleInfo
          title={t('tax.plan.abroadTitle')}
          info={
            <>
              <span className="block">{t('tax.plan.abroadNote', { fx })}</span>
              <span className="block">{t('tax.sum.principalCaveat')}</span>
            </>
          }
          testId="tax-abroad-info"
        />
        <Link to="/tax?tool=planner#tools" className="text-sm text-primary underline">
          {t('tax.sum.planLink')}
        </Link>
      </div>
      <SplitBar exempt={exempt} taxable={income} />
      <div className="grid gap-2 sm:grid-cols-2">
        <Legend tone="exempt" label={t('tax.plan.abroadExempt')} sub={t('tax.plan.abroadExemptSub')} value={exempt} />
        <Legend tone="taxable" label={t('tax.plan.abroadIncome')} sub={t('tax.plan.abroadIncomeSub')} value={income} />
      </div>
    </div>
  );
}
