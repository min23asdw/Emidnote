import { useTranslation } from 'react-i18next';
import { Check, Circle } from 'lucide-react';
import { cn } from '@/lib/cn';
import { fieldOfColumn, missingRequired, sampleValues } from '../setup';
import { FIELD_IDS, REQUIRED_FIELDS, isRequiredField, type FieldId } from '../types';
import type { SheetWizard } from '../useSheetWizard';
import { Group, Row, Select } from './parts';

function RequiredChips({ w }: { w: SheetWizard }) {
  const { t } = useTranslation();
  const missing = new Set<FieldId>(missingRequired(w.state.mapping));
  const done = REQUIRED_FIELDS.length - missing.size;
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
        <span>{t('sheet.map.progress', { done, total: REQUIRED_FIELDS.length })}</span>
        <span className="h-1.5 w-24 overflow-hidden rounded-full bg-muted" aria-hidden>
          <span
            className="block h-full rounded-full bg-primary transition-all"
            style={{ width: `${(done / REQUIRED_FIELDS.length) * 100}%` }}
          />
        </span>
      </div>
      <ul className="flex flex-wrap gap-1.5">
        {REQUIRED_FIELDS.map((f) => {
          const ok = !missing.has(f);
          return (
            <li
              key={f}
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs',
                ok ? 'bg-primary/12 text-primary' : 'bg-muted text-muted-foreground',
              )}
            >
              {ok ? <Check className="size-3" aria-hidden /> : <Circle className="size-3" aria-hidden />}
              {t(`sheet.field.${f}`)}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function MapStep({ w }: { w: SheetWizard }) {
  const { t } = useTranslation();
  const { state, headers, data, actions } = w;
  const missing = missingRequired(state.mapping);

  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">{t('sheet.map.help')}</p>
      {state.template && (
        <p className="rounded-xl bg-info/10 px-4 py-2.5 text-sm text-info" data-testid="sheet-template-used">
          {t('sheet.map.template', { name: state.template.name })}
        </p>
      )}
      <RequiredChips w={w} />
      <Group>
        {headers.map((name, col) => {
          const current = fieldOfColumn(state.mapping, col);
          const samples = sampleValues(data, col);
          const id = `sheet-col-${col}`;
          return (
            <Row
              key={col}
              trailing={
                <Select
                  id={id}
                  value={current ?? ''}
                  data-testid={id}
                  className={cn(current !== undefined && 'font-medium text-primary')}
                  onChange={(e) => actions.setField(col, (e.target.value || undefined) as FieldId | undefined)}
                >
                  <option value="">{t('sheet.map.none')}</option>
                  {FIELD_IDS.map((f) => (
                    <option key={f} value={f}>
                      {t(`sheet.field.${f}`)}
                      {isRequiredField(f) ? ` (${t('sheet.map.required')})` : ''}
                    </option>
                  ))}
                </Select>
              }
            >
              <div className="flex items-start gap-3">
                <span
                  className={cn(
                    'mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-[10px] font-semibold',
                    current !== undefined ? 'bg-primary text-primary-foreground' : 'bg-border text-muted-foreground',
                  )}
                  aria-hidden
                >
                  {current !== undefined ? <Check className="size-3" /> : col + 1}
                </span>
                <div className="min-w-0">
                  <label htmlFor={id} className="block text-sm font-medium break-words">
                    {t('sheet.map.column', { n: col + 1, name: name || t('sheet.map.emptyName') })}
                  </label>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground" title={samples.join(' | ')}>
                    <span className="sr-only">{t('sheet.map.samples')}: </span>
                    {samples.length ? samples.join(' · ') : '-'}
                  </p>
                </div>
              </div>
            </Row>
          );
        })}
      </Group>
      {missing.length > 0 && (
        <p role="status" className="sr-only" data-testid="sheet-missing">
          {t('sheet.map.missing', { fields: missing.map((f) => t(`sheet.field.${f}`)).join(', ') })}
        </p>
      )}
    </div>
  );
}
