import { useState, type SubmitEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { getDb } from '@/db/dexie';
import { defaultThaiWht, THAI_CREDIT_RATES } from '@/domain/tax/thaiDividends';
import type { ThaiCreditRate, ThaiDividend } from '@/domain/tax/types';
import { newId, saveThaiDividend, TaxInputError } from './taxStore';
import { DEC, Field, FormFooter, Select } from './ui';

interface FormState {
  symbol: string;
  payDate: string;
  gross: string;
  wht: string;
  whtTouched: boolean;
  /** Empty until the person picks it: a wrong default would overstate the credit (and the refund) under INCLUDE. */
  rate: ThaiCreditRate | '';
  note: string;
}

const start = (d?: ThaiDividend): FormState => ({
  symbol: d?.symbol ?? '',
  payDate: d?.payDate ?? '',
  gross: d?.grossTHB ?? '',
  wht: d?.whtTHB ?? '',
  whtTouched: d !== undefined,
  rate: d?.creditRate ?? '',
  note: d?.note ?? '',
});

/** Add or edit one Thai dividend. WHT follows 10% of the gross until the person types their own. */
export function ThaiDividendForm({ initial, onDone }: { initial?: ThaiDividend; onDone(): void }) {
  const { t } = useTranslation();
  const [v, setV] = useState<FormState>(() => start(initial));
  const [errors, setErrors] = useState<Set<string> | null>(null);
  const err = (path: string, message: string) => (errors?.has(path) ? message : null);

  const onGross = (e: { target: { value: string } }) => {
    const gross = e.target.value;
    if (!DEC.test(gross)) return;
    setV((x) => ({ ...x, gross, wht: x.whtTouched ? x.wht : gross ? defaultThaiWht(gross) : '' }));
  };
  const onWht = (e: { target: { value: string } }) => {
    if (DEC.test(e.target.value)) setV((x) => ({ ...x, wht: e.target.value, whtTouched: true }));
  };

  const submit = async (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    // An unpicked rate goes to the check with the rest, so one tap on save marks every field that needs fixing.
    try {
      await saveThaiDividend(getDb(), {
        id: initial?.id ?? newId('thdiv'),
        symbol: v.symbol,
        payDate: v.payDate,
        grossTHB: v.gross,
        whtTHB: v.wht || '0',
        creditRate: v.rate,
        ...(v.note ? { note: v.note } : {}),
        source: 'MANUAL',
      });
      onDone();
    } catch (error) {
      if (!(error instanceof TaxInputError)) throw error;
      setErrors(new Set(error.fields));
    }
  };

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="space-y-3 rounded-xl border bg-background p-3"
      data-testid="thdiv-form"
      aria-label={t(initial ? 'tax.thai.edit' : 'tax.thai.add')}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label={t('tax.thai.symbol')}
          value={v.symbol}
          maxLength={24}
          autoComplete="off"
          onChange={(e) => setV({ ...v, symbol: e.target.value })}
          error={err('symbol', t('tax.err.required'))}
          data-testid="thdiv-symbol"
        />
        <Field
          label={t('tax.thai.payDate')}
          type="date"
          value={v.payDate}
          onChange={(e) => setV({ ...v, payDate: e.target.value })}
          error={err('payDate', t('tax.err.date'))}
          data-testid="thdiv-date"
        />
        <Field
          label={t('tax.thai.gross')}
          inputMode="decimal"
          value={v.gross}
          onChange={onGross}
          error={err('grossTHB', t('tax.thai.errGross'))}
          data-testid="thdiv-gross"
        />
        <Field
          label={t('tax.thai.wht')}
          hint={t('tax.thai.whtHint')}
          inputMode="decimal"
          value={v.wht}
          onChange={onWht}
          error={err('whtTHB', t('tax.err.wht'))}
          data-testid="thdiv-wht"
        />
      </div>
      <div className="space-y-1">
        <Select
          label={t('tax.thai.creditRate')}
          value={v.rate}
          onChange={(e) => setV({ ...v, rate: e.target.value as ThaiCreditRate })}
          aria-describedby="thdiv-rate-help"
          aria-invalid={errors?.has('creditRate') || undefined}
          aria-required
          data-testid="thdiv-rate"
        >
          <option value="" disabled>
            {t('tax.thai.rateChoose')}
          </option>
          {THAI_CREDIT_RATES.map((r) => (
            <option key={r} value={r}>
              {t(`tax.thai.rate.${r}`)}
            </option>
          ))}
        </Select>
        <p id="thdiv-rate-help" className="text-xs text-muted-foreground">
          {t(`tax.thai.rateHelp.${v.rate || 'none'}`)}
        </p>
        {errors?.has('creditRate') && (
          <p role="alert" className="text-xs text-destructive" data-testid="thdiv-rate-error">
            {t('tax.thai.errRate')}
          </p>
        )}
      </div>
      <Field
        label={t('tax.thai.note')}
        value={v.note}
        maxLength={500}
        onChange={(e) => setV({ ...v, note: e.target.value })}
        data-testid="thdiv-note"
      />
      <FormFooter invalid={errors !== null} saveTestId="thdiv-save" onCancel={onDone} />
    </form>
  );
}
