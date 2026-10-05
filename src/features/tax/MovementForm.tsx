import { useState, type SubmitEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { getDb } from '@/db/dexie';
import { Button } from '@/components/ui/button';
import type { CashMoveKind, CashMovement } from '@/domain/tax/types';
import { newId, saveMovement, TaxInputError } from './taxStore';
import { Field, Select } from './ui';

export const KINDS: CashMoveKind[] = [
  'THB_TO_USD',
  'USD_TO_THB',
  'DEPOSIT_USD',
  'WITHDRAW_USD',
  'INTEREST',
  'DEPOSIT_THB',
  'WITHDRAW_THB',
];
const DEC = /^\d*(\.\d*)?$/;

type Values = {
  date: string;
  kind: CashMoveKind;
  usd: string;
  thb: string;
  fx: string;
  home: boolean;
  ref: string;
  note: string;
};

const fromMovement = (m?: CashMovement): Values => ({
  date: m?.date ?? '',
  kind: m?.kind ?? 'USD_TO_THB',
  usd: m?.amountUSD ?? '',
  thb: m?.amountTHB ?? '',
  fx: m?.fx ?? '',
  home: m ? m.isRemittanceToThailand : true,
  ref: m?.evidenceRef ?? '',
  note: m?.note ?? '',
});

/** Add or edit one cash movement by hand (M9: most come from the Dime! Save / FCD statements). */
export function MovementForm({ movement, onDone }: { movement?: CashMovement; onDone(): void }) {
  const { t } = useTranslation();
  const [v, setV] = useState<Values>(() => fromMovement(movement));
  const [errors, setErrors] = useState<Set<string> | null>(null);
  /** The message under a field the store rejected (paths as in TaxInputError). */
  const err = (path: string, message = t('tax.err.number')) => (errors?.has(path) ? message : null);
  const set = (patch: Partial<Values>) => setV((x) => ({ ...x, ...patch }));
  const num = (k: 'usd' | 'thb' | 'fx') => (e: { target: { value: string } }) =>
    DEC.test(e.target.value) && set({ [k]: e.target.value });
  const thbOnly = v.kind === 'DEPOSIT_THB' || v.kind === 'WITHDRAW_THB';

  const submit = async (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    try {
      await saveMovement(getDb(), {
        id: movement?.id ?? newId('cash'),
        date: v.date,
        kind: v.kind,
        ...(v.usd && !thbOnly ? { amountUSD: v.usd } : {}),
        ...(v.thb ? { amountTHB: v.thb } : {}),
        ...(v.fx ? { fx: v.fx } : {}),
        isRemittanceToThailand: v.kind === 'USD_TO_THB' && v.home,
        source: movement?.source ?? 'MANUAL',
        ...(v.ref ? { evidenceRef: v.ref } : {}),
        ...(v.note ? { note: v.note } : {}),
      });
      onDone();
    } catch (err) {
      if (!(err instanceof TaxInputError)) throw err;
      setErrors(new Set(err.fields));
    }
  };

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="space-y-3 rounded-xl border bg-background p-3"
      data-testid="movement-form"
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <Field
          label={t('tax.move.date')}
          type="date"
          value={v.date}
          onChange={(e) => set({ date: e.target.value })}
          error={err('date', t('tax.err.date'))}
          data-testid="move-date"
        />
        <Select
          label={t('tax.move.kind')}
          value={v.kind}
          onChange={(e) => set({ kind: e.target.value as CashMoveKind })}
          data-testid="move-kind"
        >
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`tax.kind.${k}`)}
            </option>
          ))}
        </Select>
        {!thbOnly && (
          <Field
            label={t('tax.move.usd')}
            inputMode="decimal"
            value={v.usd}
            onChange={num('usd')}
            error={err('amountUSD')}
            data-testid="move-usd"
          />
        )}
        <Field
          label={t('tax.move.thb')}
          inputMode="decimal"
          value={v.thb}
          onChange={num('thb')}
          error={err('amountTHB')}
          data-testid="move-thb"
        />
        {!thbOnly && (
          <Field
            label={t('tax.move.fx')}
            hint={t('tax.move.fxHint')}
            inputMode="decimal"
            value={v.fx}
            onChange={num('fx')}
            error={err('fx', t('tax.err.fx'))}
            data-testid="move-fx"
          />
        )}
        <Field label={t('tax.move.ref')} value={v.ref} maxLength={200} onChange={(e) => set({ ref: e.target.value })} />
      </div>
      {v.kind === 'USD_TO_THB' && (
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-5"
            checked={v.home}
            onChange={(e) => set({ home: e.target.checked })}
            data-testid="move-home"
          />
          {t('tax.move.home')}
        </label>
      )}
      <Field
        label={t('tax.move.note')}
        value={v.note}
        maxLength={500}
        onChange={(e) => set({ note: e.target.value })}
      />
      {errors && (
        <p role="alert" className="text-sm text-danger">
          {t('tax.form.invalidMarked')}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" data-testid="move-save">
          {t('tax.form.save')}
        </Button>
        <Button variant="ghost" onClick={onDone}>
          {t('tax.form.cancel')}
        </Button>
      </div>
    </form>
  );
}
