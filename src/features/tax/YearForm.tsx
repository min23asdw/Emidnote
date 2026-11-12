import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Trash2, Wallet } from 'lucide-react';
import { getDb } from '@/db/dexie';
import { Button } from '@/components/ui/button';
import type { Deduction, IncomeSection, OtherIncome, TaxYear } from '@/domain/tax/types';
import { newId, saveTaxYear } from './taxStore';
import { useAutoSave } from './useAutoSave';
import { AutoSaveStatus, Field, InfoTip, Select } from './ui';

const SECTIONS: IncomeSection[] = ['40(1)', '40(2)', '40(4)', '40(5)', '40(6)', '40(7)', '40(8)'];
const DEC = /^\d*(\.\d*)?$/;
const WHT_SECTIONS: readonly string[] = ['40(1)', '40(2)', '40(4)'];

type Draft = Omit<TaxYear, 'residentDays'> & { residentDays: string };

const toDraft = (r: TaxYear): Draft => ({
  ...r,
  residentDays: r.residentDays === undefined ? '' : String(r.residentDays),
});

/** A row the user has started but not finished is kept on screen and left out of the saved year until it is. */
const incomeReady = (o: OtherIncome) => o.amount !== '';
const deductionReady = (x: Deduction) => x.amount !== '' && x.label.trim() !== '';

/** What gets stored: finished rows only, and no days until some are typed. */
function toRecord(d: Draft): TaxYear {
  const { residentDays, ...rest } = d;
  return {
    ...rest,
    otherIncome: rest.otherIncome.filter(incomeReady),
    deductions: rest.deductions.filter(deductionReady),
    ...(residentDays === '' ? {} : { residentDays: Number(residentDays) }),
  };
}

/**
 * The store names a bad field by its index in the saved (filtered) lists; the form shows rows by id. Turn
 * "otherIncome.1.amount" into "<id of that row>.amount" so the mark lands on the right row.
 */
function errorKeys(fields: ReadonlySet<string>, d: Draft): Set<string> {
  const saved = { otherIncome: d.otherIncome.filter(incomeReady), deductions: d.deductions.filter(deductionReady) };
  const out = new Set<string>();
  for (const f of fields) {
    const [list, i, field] = f.split('.');
    const row = (list === 'otherIncome' || list === 'deductions') && saved[list][Number(i)];
    out.add(row ? `${row.id}.${field}` : f);
  }
  return out;
}

/**
 * Step 1, "ข้อมูลของคุณปีนี้": days in Thailand, other income and deductions. Saves by itself as the user types (user
 * feedback: the save button left it unclear whether anything was stored); the step's summary line above updates too.
 */
export function YearForm({ record }: { record: TaxYear }) {
  const { t } = useTranslation();
  const [d, setD] = useState<Draft>(() => toDraft(record));
  const daysError = d.residentDays !== '' && Number(d.residentDays) > 366 ? t('tax.err.days') : null;
  const save = useAutoSave(toRecord(d), (r) => saveTaxYear(getDb(), r), { enabled: daysError === null });
  const errors = errorKeys(save.errors, d);
  const err = (key: string, message = t('tax.err.number')) => (errors.has(key) ? message : null);

  const setIncome = (id: string, patch: Partial<OtherIncome>) =>
    setD((x) => ({ ...x, otherIncome: x.otherIncome.map((o) => (o.id === id ? { ...o, ...patch } : o)) }));
  const setDeduction = (id: string, patch: Partial<Deduction>) =>
    setD((x) => ({ ...x, deductions: x.deductions.map((o) => (o.id === id ? { ...o, ...patch } : o)) }));

  return (
    <div className="space-y-5" data-testid="tax-year-form">
      <Field
        className="max-w-xs"
        label={t('tax.form.days')}
        hint={t('tax.form.daysHint')}
        inputMode="numeric"
        placeholder="0–366"
        value={d.residentDays}
        onChange={(e) => /^\d{0,3}$/.test(e.target.value) && setD((x) => ({ ...x, residentDays: e.target.value }))}
        error={daysError ?? err('residentDays', t('tax.err.days'))}
        data-testid="tax-days"
      />

      {/* The income is what the whole tax rests on (user feedback: "other income" read as optional, but it is where
          the salary goes), so it stands out from the rest of the form. */}
      <fieldset
        className="rounded-card border-2 border-primary/40 bg-primary/5 p-3 sm:p-4"
        data-testid="tax-income-box"
      >
        <legend className="float-left flex w-full items-center gap-2 text-base font-semibold text-primary">
          <Wallet className="size-5" aria-hidden />
          {t('tax.form.income')}
        </legend>
        <div className="clear-both space-y-3 pt-1">
          <p className="text-sm text-muted-foreground">{t('tax.form.incomeHint')}</p>
          {d.otherIncome.map((o, i) => {
            const wht = WHT_SECTIONS.includes(o.section);
            return (
              <div key={o.id} className="space-y-2 rounded-lg border bg-card p-3" data-testid={`tax-income-row-${i}`}>
                {/* Phone: a header with the delete button, the amount full width, then section and tax withheld side
                    by side (user feedback: the four-in-a-row grid wrapped into uneven boxes). */}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-muted-foreground">
                    {t('tax.form.incomeRow', { n: i + 1 })}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="-my-1 -mr-2"
                    aria-label={t('tax.form.remove')}
                    onClick={() => setD((x) => ({ ...x, otherIncome: x.otherIncome.filter((r) => r.id !== o.id) }))}
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                </div>
                <div className="grid grid-cols-2 items-start gap-3 sm:grid-cols-[7rem_1fr_1fr]">
                  <Select
                    label={t('tax.form.section')}
                    value={o.section}
                    onChange={(e) =>
                      setIncome(o.id, { section: e.target.value as IncomeSection, whtPaid: '', expense: '' })
                    }
                  >
                    {SECTIONS.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </Select>
                  <Field
                    className="col-span-2 row-start-1 sm:col-span-1 sm:row-start-auto"
                    label={t('tax.form.amount')}
                    inputMode="decimal"
                    value={o.amount}
                    onChange={(e) => DEC.test(e.target.value) && setIncome(o.id, { amount: e.target.value })}
                    error={err(`${o.id}.amount`)}
                    data-testid={`tax-income-${i}`}
                  />
                  <Field
                    label={wht ? t('tax.form.whtPaid') : t('tax.form.expense')}
                    inputMode="decimal"
                    value={(wht ? o.whtPaid : o.expense) ?? ''}
                    onChange={(e) =>
                      DEC.test(e.target.value) &&
                      setIncome(o.id, wht ? { whtPaid: e.target.value } : { expense: e.target.value })
                    }
                    error={err(`${o.id}.whtPaid`) ?? err(`${o.id}.expense`)}
                  />
                </div>
                {!incomeReady(o) && <p className="text-xs text-muted-foreground">{t('tax.autosave.rowIncomplete')}</p>}
              </div>
            );
          })}
          <Button
            variant={d.otherIncome.length === 0 ? 'primary' : 'secondary'}
            size="sm"
            onClick={() =>
              setD((x) => ({
                ...x,
                otherIncome: [...x.otherIncome, { id: newId('inc'), section: '40(1)', amount: '' }],
              }))
            }
            data-testid="tax-add-income"
          >
            <Plus className="size-4" aria-hidden /> {t('tax.form.addIncome')}
          </Button>
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="mb-1 flex items-center gap-1 text-sm font-semibold">
          {t('tax.form.deductions')}
          <InfoTip>{t('tax.form.personal')}</InfoTip>
        </legend>
        {d.deductions.map((x) => (
          <div key={x.id} className="space-y-1 rounded-lg border bg-muted/30 p-3">
            <div className="grid grid-cols-[1fr_8rem_auto] items-start gap-2">
              <Field
                label={t('tax.form.label')}
                value={x.label}
                maxLength={120}
                onChange={(e) => setDeduction(x.id, { label: e.target.value })}
                error={err(`${x.id}.label`, t('tax.err.required'))}
              />
              <Field
                label={t('tax.form.amount')}
                inputMode="decimal"
                value={x.amount}
                onChange={(e) => DEC.test(e.target.value) && setDeduction(x.id, { amount: e.target.value })}
                error={err(`${x.id}.amount`)}
              />
              <Button
                variant="ghost"
                className="mt-6"
                aria-label={t('tax.form.remove')}
                onClick={() => setD((v) => ({ ...v, deductions: v.deductions.filter((r) => r.id !== x.id) }))}
              >
                <Trash2 className="size-4" aria-hidden />
              </Button>
            </div>
            {!deductionReady(x) && <p className="text-xs text-muted-foreground">{t('tax.autosave.rowIncomplete')}</p>}
          </div>
        ))}
        <Button
          variant="secondary"
          size="sm"
          onClick={() =>
            setD((v) => ({
              ...v,
              deductions: [...v.deductions, { id: newId('ded'), code: 'USER', label: '', amount: '' }],
            }))
          }
          data-testid="tax-add-deduction"
        >
          <Plus className="size-4" aria-hidden /> {t('tax.form.addDeduction')}
        </Button>
      </fieldset>

      <AutoSaveStatus state={save} testId="tax-year-status" />
    </div>
  );
}
