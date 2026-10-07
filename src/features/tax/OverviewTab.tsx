import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Trash2 } from 'lucide-react';
import Decimal from 'decimal.js';
import { getDb } from '@/db/dexie';
import { Button } from '@/components/ui/button';
import { Card, CardTitle } from '@/components/ui/card';
import { usePrefs } from '@/app/prefs';
import { marginalCurve, taxTable } from '@/domain/tax/brackets';
import type { TaxYearResult } from '@/domain/tax/model';
import type { Deduction, IncomeSection, OtherIncome, TaxYear } from '@/domain/tax/types';
import { ChartCard } from '@/features/dashboard/ChartCard';
import { EChart } from '@/features/dashboard/charts/EChart';
import { useChartTheme } from '@/features/dashboard/charts/theme';
import { axisStyle, tooltipStyle } from '@/features/dashboard/fmt';
import { newId, saveTaxYear, TaxInputError } from './taxStore';
import type { TaxData } from './useTaxData';
import { Field, InfoTip, Note, pct, SaveState, Select, SimpleTable, Stat, thb, yearLabel } from './ui';

const SECTIONS: IncomeSection[] = ['40(1)', '40(2)', '40(4)', '40(5)', '40(6)', '40(7)', '40(8)'];
const DEC = /^\d*(\.\d*)?$/;

/** "ภาพรวมปี": the year's facts (days in Thailand, other income, deductions) and the resulting tax. */
/** Both valuations side by side (details tool). */
export function ResultCard({ result, gainSection }: { result: TaxYearResult; gainSection: string }) {
  const { t } = useTranslation();
  const { locale } = usePrefs();
  const m = result.main;
  const r = result.reference;
  const rows: [string, string, string][] = [
    [t('tax.calc.other'), m.assessable.other, r.assessable.other],
    [t('tax.calc.gain', { section: gainSection }), m.assessable.gain, r.assessable.gain],
    [t('tax.calc.dividend'), m.assessable.dividend, r.assessable.dividend],
    [t('tax.calc.interest'), m.assessable.interest, r.assessable.interest],
    [t('tax.calc.assessable'), m.assessable.total, r.assessable.total],
    [t('tax.calc.expenses'), `-${m.expenses}`, `-${r.expenses}`],
    [t('tax.calc.deductions'), `-${m.deductions}`, `-${r.deductions}`],
    [t('tax.calc.net'), m.netIncome, r.netIncome],
    [t('tax.calc.tax'), m.tax, r.tax],
    [t('tax.calc.ftc'), `-${m.ftc.credit}`, `-${r.ftc.credit}`],
    [t('tax.calc.wht'), `-${m.whtPaid}`, `-${r.whtPaid}`],
    [t('tax.calc.payable'), m.payable, r.payable],
  ];
  return (
    <Card className="space-y-4" data-testid="tax-result">
      <CardTitle>{t('tax.calc.title', { year: yearLabel(result.year, locale) })}</CardTitle>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label={t('tax.calc.net')} value={thb(m.netIncome)} />
        <Stat
          label={t('tax.calc.tax')}
          value={thb(m.tax)}
          sub={t('tax.calc.effective', { pct: pct(m.effectiveRate) })}
          testId="tax-total"
        />
        <Stat
          label={t('tax.calc.foreignDelta')}
          value={thb(m.foreignDeltaTax)}
          sub={t('tax.calc.marginal', { pct: pct(m.marginalRate, 0) })}
          testId="tax-foreign-delta"
        />
        <Stat
          label={new Decimal(m.payable).lt(0) ? t('tax.calc.refund') : t('tax.calc.payable')}
          value={thb(new Decimal(m.payable).abs().toFixed())}
          testId="tax-payable"
        />
      </div>
      {/* Phones: the main figures only; the reference column stays on wider screens (audit: it was cut off). */}
      <SimpleTable
        className="sm:hidden"
        head={[t('tax.calc.item'), t('tax.calc.mainShort')]}
        rows={rows.map(([label, a]) => [label, thb(a)])}
      />
      <SimpleTable
        className="hidden sm:block"
        testId="tax-calc-table"
        head={[t('tax.calc.item'), t('tax.calc.main'), t('tax.calc.reference')]}
        rows={rows.map(([label, a, b]) => [label, thb(a), thb(b)])}
      />
      <p className="text-xs text-muted-foreground">{t('tax.calc.methods')}</p>
      <details>
        <summary className="cursor-pointer text-sm font-medium">{t('tax.calc.brackets')}</summary>
        <SimpleTable
          className="mt-2"
          head={[t('tax.calc.band'), t('tax.calc.rate'), t('tax.calc.taxed'), t('tax.calc.tax')]}
          rows={m.breakdown.map((b) => [
            `${thb(b.from)} – ${b.to ? thb(b.to) : '∞'}`,
            pct(b.rate, 0),
            thb(b.taxed),
            thb(b.tax),
          ])}
        />
      </details>
    </Card>
  );
}

export function MarginalChart({ result }: { result: TaxYearResult }) {
  const { t } = useTranslation();
  const theme = useChartTheme();
  // Memo keys are strings: Decimals and borrowed tables are new objects on every render.
  const foreign = new Decimal(result.main.assessable.total).minus(result.main.assessable.other).toFixed();
  const max = Decimal.max(1_000_000, new Decimal(foreign).mul(2)).toFixed();
  const curve = useMemo(
    () => marginalCurve(result.baseNet, max, taxTable(result.year).table.brackets),
    [result.baseNet, max, result.year],
  );
  const option = useMemo(
    () => ({
      grid: { left: 8, right: 16, top: 16, bottom: 28, containLabel: true },
      tooltip: { ...tooltipStyle(theme), trigger: 'axis' },
      xAxis: { type: 'value', name: t('tax.chart.x'), nameLocation: 'middle', nameGap: 28, ...axisStyle(theme) },
      yAxis: { type: 'value', ...axisStyle(theme) },
      series: [
        {
          type: 'line',
          name: t('tax.chart.y'),
          data: curve.map((p) => [Number(p.extra), Number(p.deltaTax)]),
          showSymbol: true,
          lineStyle: { color: theme.accent, width: 2 },
          itemStyle: { color: theme.accent },
        },
        ...(new Decimal(foreign).gt(0)
          ? [
              {
                type: 'line',
                name: t('tax.chart.you'),
                data: [],
                markLine: {
                  symbol: 'none',
                  label: { formatter: t('tax.chart.you'), color: theme.fg },
                  lineStyle: { color: theme.fg, type: 'dashed' },
                  data: [{ xAxis: Number(foreign) }],
                },
              },
            ]
          : []),
      ],
    }),
    [curve, theme, t, foreign],
  );
  return (
    <ChartCard
      id="tax-marginal"
      title={t('tax.chart.title')}
      info={t('tax.chart.info')}
      table={() => ({
        columns: [t('tax.chart.x'), t('tax.chart.y'), t('tax.calc.rate')],
        rows: curve.map((p) => [thb(p.extra), thb(p.deltaTax), pct(p.rate, 0)]),
      })}
    >
      {(ref) => (
        <EChart
          ref={ref}
          option={option}
          height={260}
          label={t('tax.chart.title')}
          theme={theme}
          testId="tax-marginal-chart"
          blurWhenMasked
        />
      )}
    </ChartCard>
  );
}

/** Less common notes (details tool): table borrowed, options, rewards, 48(2). */
export function Flags({ data, result }: { data: TaxData; result: TaxYearResult }) {
  const { t } = useTranslation();
  const { model } = data;
  // Filing dates live in the summary; days, remittance and unmatched-sale notes live in their steps.
  return (
    <Card className="space-y-2" data-testid="tax-flags">
      <CardTitle>{t('tax.flags.title')}</CardTitle>
      {result.tableAssumed && <Note tone="warn">{t('tax.flags.tableAssumed')}</Note>}
      {result.resident === false && <Note>{t('tax.flags.nonResident')}</Note>}
      {model.hasOptionGains && <Note tone="warn">{t('tax.flags.options')}</Note>}
      {model.hasZeroCostRewardSales && <Note tone="warn">{t('tax.flags.rewards')}</Note>}
      {result.main.section48_2Check && <Note tone="warn">{t('tax.flags.s48')}</Note>}
      <Note>{t('tax.flags.form')}</Note>
    </Card>
  );
}

type Draft = Omit<TaxYear, 'residentDays'> & { residentDays: string };

export function YearForm({ record }: { record: TaxYear }) {
  const { t } = useTranslation();
  const toDraft = (r: TaxYear): Draft => ({
    ...r,
    residentDays: r.residentDays === undefined ? '' : String(r.residentDays),
  });
  const [d, setD] = useState<Draft>(() => toDraft(record));
  const [status, setStatus] = useState<'idle' | 'saved' | 'error'>('idle');
  const [errors, setErrors] = useState<Set<string>>(new Set());
  const err = (path: string, message = t('tax.err.number')) => (errors.has(path) ? message : null);
  // Caught while typing, not only on save (audit: 400 days only failed with a generic message).
  const daysError = d.residentDays !== '' && Number(d.residentDays) > 366 ? t('tax.err.days') : null;

  const setIncome = (i: number, patch: Partial<OtherIncome>) =>
    setD((x) => ({ ...x, otherIncome: x.otherIncome.map((o, j) => (j === i ? { ...o, ...patch } : o)) }));
  const setDeduction = (i: number, patch: Partial<Deduction>) =>
    setD((x) => ({ ...x, deductions: x.deductions.map((o, j) => (j === i ? { ...o, ...patch } : o)) }));
  const dec = (v: string) => DEC.test(v);

  const save = async () => {
    try {
      const { residentDays, ...rest } = d;
      await saveTaxYear(getDb(), { ...rest, ...(residentDays === '' ? {} : { residentDays: Number(residentDays) }) });
      setErrors(new Set());
      setStatus('saved');
    } catch (e) {
      if (!(e instanceof TaxInputError)) throw e;
      setErrors(new Set(e.fields));
      setStatus('error');
    }
  };

  return (
    <div className="space-y-4" data-testid="tax-year-form">
      <Field
        className="max-w-xs"
        label={t('tax.form.days')}
        hint={t('tax.form.daysHint')}
        inputMode="numeric"
        value={d.residentDays}
        onChange={(e) => /^\d{0,3}$/.test(e.target.value) && setD({ ...d, residentDays: e.target.value })}
        error={daysError ?? err('residentDays', t('tax.err.days'))}
        data-testid="tax-days"
      />
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t('tax.form.income')}</legend>
        {d.otherIncome.map((o, i) => (
          <div key={o.id} className="grid grid-cols-[6rem_1fr_auto] items-end gap-2 sm:grid-cols-[6rem_1fr_1fr_auto]">
            <Select
              label={t('tax.form.section')}
              value={o.section}
              onChange={(e) => setIncome(i, { section: e.target.value as IncomeSection, whtPaid: '', expense: '' })}
            >
              {SECTIONS.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </Select>
            <Field
              label={t('tax.form.amount')}
              inputMode="decimal"
              value={o.amount}
              onChange={(e) => dec(e.target.value) && setIncome(i, { amount: e.target.value })}
              error={err(`otherIncome.${i}.amount`)}
              data-testid={`tax-income-${i}`}
            />
            <Field
              className="col-span-2 row-start-2 sm:col-span-1 sm:row-start-auto"
              label={
                ['40(1)', '40(2)'].includes(o.section) || o.section === '40(4)'
                  ? t('tax.form.whtPaid')
                  : t('tax.form.expense')
              }
              inputMode="decimal"
              value={(['40(1)', '40(2)', '40(4)'].includes(o.section) ? o.whtPaid : o.expense) ?? ''}
              onChange={(e) =>
                dec(e.target.value) &&
                setIncome(
                  i,
                  ['40(1)', '40(2)', '40(4)'].includes(o.section)
                    ? { whtPaid: e.target.value }
                    : { expense: e.target.value },
                )
              }
              error={err(`otherIncome.${i}.whtPaid`) ?? err(`otherIncome.${i}.expense`)}
            />
            <Button
              variant="ghost"
              aria-label={t('tax.form.remove')}
              onClick={() => setD({ ...d, otherIncome: d.otherIncome.filter((_, j) => j !== i) })}
            >
              <Trash2 className="size-4" aria-hidden />
            </Button>
          </div>
        ))}
        <Button
          variant="secondary"
          size="sm"
          onClick={() =>
            setD({ ...d, otherIncome: [...d.otherIncome, { id: newId('inc'), section: '40(1)', amount: '' }] })
          }
          data-testid="tax-add-income"
        >
          <Plus className="size-4" aria-hidden /> {t('tax.form.addIncome')}
        </Button>
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="flex items-center gap-1 text-sm font-medium">
          {t('tax.form.deductions')}
          <InfoTip>{t('tax.form.personal')}</InfoTip>
        </legend>
        {d.deductions.map((x, i) => (
          <div key={x.id} className="grid grid-cols-[1fr_8rem_auto] items-end gap-2">
            <Field
              label={t('tax.form.label')}
              value={x.label}
              maxLength={120}
              onChange={(e) => setDeduction(i, { label: e.target.value })}
              error={err(`deductions.${i}.label`, t('tax.err.required'))}
            />
            <Field
              label={t('tax.form.amount')}
              inputMode="decimal"
              value={x.amount}
              onChange={(e) => dec(e.target.value) && setDeduction(i, { amount: e.target.value })}
              error={err(`deductions.${i}.amount`)}
            />
            <Button
              variant="ghost"
              aria-label={t('tax.form.remove')}
              onClick={() => setD({ ...d, deductions: d.deductions.filter((_, j) => j !== i) })}
            >
              <Trash2 className="size-4" aria-hidden />
            </Button>
          </div>
        ))}
        <Button
          variant="secondary"
          size="sm"
          onClick={() =>
            setD({ ...d, deductions: [...d.deductions, { id: newId('ded'), code: 'USER', label: '', amount: '' }] })
          }
        >
          <Plus className="size-4" aria-hidden /> {t('tax.form.addDeduction')}
        </Button>
      </fieldset>
      <div className="flex items-center gap-3">
        <Button onClick={() => void save()} disabled={daysError !== null} data-testid="tax-year-save">
          {t('tax.form.save')}
        </Button>
        <SaveState state={status} />
      </div>
    </div>
  );
}
