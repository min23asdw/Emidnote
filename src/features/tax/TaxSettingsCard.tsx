import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getDb } from '@/db/dexie';
import { Card, CardTitle } from '@/components/ui/card';
import type { AllocationPolicy, TaxSettings } from '@/domain/tax/types';
import { saveTaxSettings, TaxInputError } from './taxStore';
import { AutoSaveStatus, Field, Note, Select } from './ui';
import { useAutoSave } from './useAutoSave';

const POLICIES: AllocationPolicy[] = [
  'PRE2024_FIRST_THEN_PRINCIPAL',
  'PRINCIPAL_FIRST',
  'PRO_RATA',
  'GAINS_FIRST',
  'MANUAL',
];
const DEC = /^\d*(\.\d*)?$/;

/** The choices behind every figure: cost method, allocation policy, pre-2024 money, loss netting, income class. */
export function TaxSettingsCard({ settings }: { settings: TaxSettings }) {
  const { t } = useTranslation();
  const [pre, setPre] = useState(settings.pre2024USD);
  const [evidence, setEvidence] = useState(settings.pre2024Evidence ?? '');
  const [error, setError] = useState(false);
  // The pre-2024 amount saves by itself like the other forms on the page (user feedback on save buttons).
  const preState = useAutoSave({ pre, evidence }, (v) =>
    saveTaxSettings(getDb(), { pre2024USD: v.pre || '0', pre2024Evidence: v.evidence }),
  );
  const save = async (patch: Partial<TaxSettings>) => {
    try {
      await saveTaxSettings(getDb(), patch);
      setError(false);
    } catch (e) {
      if (!(e instanceof TaxInputError)) throw e;
      setError(true);
    }
  };

  return (
    <Card className="space-y-3" data-testid="tax-settings">
      <CardTitle>{t('tax.settings.title')}</CardTitle>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select
          label={t('tax.settings.policy')}
          value={settings.policy}
          onChange={(e) => void save({ policy: e.target.value as AllocationPolicy })}
          data-testid="tax-policy"
        >
          {POLICIES.map((p) => (
            <option key={p} value={p}>
              {t(`tax.policy.${p}`)}
            </option>
          ))}
        </Select>
        <Select
          label={t('tax.settings.cost')}
          value={settings.costMethod}
          onChange={(e) => void save({ costMethod: e.target.value as TaxSettings['costMethod'] })}
          data-testid="tax-cost-method"
        >
          <option value="FIFO">{t('tax.settings.fifo')}</option>
          <option value="AVERAGE">{t('tax.settings.average')}</option>
        </Select>
        <Select
          label={t('tax.settings.section')}
          value={settings.gainSection}
          onChange={(e) => void save({ gainSection: e.target.value as TaxSettings['gainSection'] })}
        >
          <option value="40(4)(ช)">40(4)(ช) — {t('tax.settings.default')}</option>
          <option value="40(8)">40(8)</option>
        </Select>
        <label className="flex min-h-11 items-center gap-2 self-end text-sm">
          <input
            type="checkbox"
            className="size-5"
            checked={settings.lossNetting}
            onChange={(e) => void save({ lossNetting: e.target.checked })}
            data-testid="tax-loss-netting"
          />
          {t('tax.settings.netting')}
        </label>
      </div>
      <p className="text-xs text-muted-foreground">{t(`tax.policyInfo.${settings.policy}`)}</p>
      <Note tone="warn">{t('tax.settings.policyNote')}</Note>
      {settings.lossNetting && <Note tone="warn">{t('tax.settings.nettingNote')}</Note>}
      <p className="text-xs text-muted-foreground">{t('tax.settings.costNote')}</p>
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr] sm:items-start">
        <Field
          label={t('tax.settings.pre2024')}
          inputMode="decimal"
          value={pre}
          onChange={(e) => DEC.test(e.target.value) && setPre(e.target.value)}
          data-testid="tax-pre2024"
        />
        <Field
          label={t('tax.settings.evidence')}
          value={evidence}
          maxLength={500}
          onChange={(e) => setEvidence(e.target.value)}
        />
      </div>
      <AutoSaveStatus state={preState} testId="tax-pre2024-status" />
      <p className="text-xs text-muted-foreground">{t('tax.settings.pre2024Hint')}</p>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {t('tax.form.invalid')}
        </p>
      )}
    </Card>
  );
}
