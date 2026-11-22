import { useTranslation } from 'react-i18next';
import { CalendarClock, Info } from 'lucide-react';
import { SIDE_CHOICES, type DateFormat, type DecimalMark, type SideChoice } from '../types';
import type { SheetWizard } from '../useSheetWizard';
import { Group, Row, Segmented, Select } from './parts';

const DATE_OPTIONS: DateFormat[] = ['auto', 'DMY', 'MDY', 'YMD'];
const DECIMAL_OPTIONS: DecimalMark[] = ['auto', '.', ','];

export function FormatStep({ w }: { w: SheetWizard }) {
  const { t } = useTranslation();
  const { state, format, dateDetected, sideValues, actions } = w;
  const hasDate = state.mapping.tradeDate !== undefined || state.mapping.settlementDate !== undefined;
  const ask = hasDate && state.format.dateFormat === 'auto' && dateDetected.kind === 'ambiguous';
  const decimalLabel = (o: DecimalMark) =>
    o === 'auto' ? t('sheet.format.decimalAuto') : o === '.' ? t('sheet.format.dot') : t('sheet.format.comma');

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Segmented
          name="sheet-date-format"
          label={t('sheet.format.date')}
          value={state.format.dateFormat}
          testId="sheet-date-format"
          options={DATE_OPTIONS.map((o) => ({
            value: o,
            label: o === 'auto' ? t('sheet.format.dateAuto') : t(`sheet.format.${o}`),
          }))}
          onChange={actions.setDateFormat}
        />
        {ask && (
          <p
            role="status"
            className="flex items-start gap-2 rounded-xl bg-accent/20 px-4 py-2.5 text-sm"
            data-testid="sheet-date-ask"
          >
            <CalendarClock className="mt-0.5 size-4 shrink-0" aria-hidden />
            {t('sheet.format.dateAsk')}
          </p>
        )}
        <p className="flex items-start gap-1.5 px-1 text-xs text-muted-foreground">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {t('sheet.format.buddhist')}
        </p>
      </div>

      <Segmented
        name="sheet-decimal"
        label={t('sheet.format.decimal')}
        value={state.format.decimal}
        options={DECIMAL_OPTIONS.map((o) => ({ value: o, label: decimalLabel(o) }))}
        onChange={actions.setDecimal}
      />

      {sideValues.length > 0 && (
        <Group title={t('sheet.format.sides')} footer={t('sheet.format.sidesHelp')}>
          {sideValues.map((v, i) => (
            <Row
              key={v.key}
              trailing={
                <Select
                  id={`sheet-side-${i}`}
                  value={format.sideMap[v.key] ?? ''}
                  onChange={(e) => e.target.value && actions.setSide(v.key, e.target.value as SideChoice)}
                >
                  <option value="" disabled>
                    {t('sheet.format.unassigned')}
                  </option>
                  {SIDE_CHOICES.map((c) => (
                    <option key={c} value={c}>
                      {t(`sheet.side.${c}`)}
                    </option>
                  ))}
                </Select>
              }
            >
              <label htmlFor={`sheet-side-${i}`} className="block text-sm break-words">
                <span className="font-medium">{v.raw}</span>{' '}
                <span className="text-muted-foreground">· {t('sheet.format.count', { count: v.count })}</span>
              </label>
            </Row>
          ))}
        </Group>
      )}
    </div>
  );
}
