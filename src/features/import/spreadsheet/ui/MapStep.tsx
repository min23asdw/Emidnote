import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/cn';
import { fieldOfColumn, missingRequired, sampleValues } from '../setup';
import { OPTIONAL_FIELDS, REQUIRED_FIELDS, type FieldId } from '../types';
import type { SheetWizard } from '../useSheetWizard';
import { Group, Row, Select } from './parts';

function StatusDot({ required, mapped }: { required: boolean; mapped: boolean }) {
  return (
    <span
      className={cn(
        'mt-0.5 grid size-5 shrink-0 place-items-center rounded-full',
        mapped && 'bg-primary text-primary-foreground',
        !mapped && required && 'ring-2 ring-warn ring-inset',
        !mapped && !required && 'ring-1 ring-border ring-inset',
      )}
      aria-hidden
    >
      {mapped && <Check className="size-3" strokeWidth={3} />}
    </span>
  );
}

/** One app field and the file column that feeds it, with that column's first values underneath. */
function FieldRow({ w, field, required }: { w: SheetWizard; field: FieldId; required: boolean }) {
  const { t } = useTranslation();
  const { state, headers, data, actions } = w;
  const col = state.mapping[field];
  const mapped = col !== undefined;
  const samples = mapped ? sampleValues(data, col) : [];
  const id = `sheet-field-${field}`;
  const columnName = (i: number) => t('sheet.map.column', { n: i + 1, name: headers[i] || t('sheet.map.emptyName') });

  return (
    <Row
      trailing={
        <Select
          id={id}
          data-testid={id}
          value={mapped ? col : ''}
          className={cn(!mapped && required && 'text-muted-foreground')}
          onChange={(e) => {
            const v = e.target.value;
            if (v !== '') actions.setField(Number(v), field);
            else if (mapped) actions.setField(col, undefined);
          }}
        >
          <option value="">{required ? t('sheet.map.pick') : t('sheet.map.none')}</option>
          {headers.map((_, i) => {
            const other = fieldOfColumn(state.mapping, i);
            const note =
              other && other !== field ? ` · ${t('sheet.map.usedBy', { field: t(`sheet.field.${other}`) })}` : '';
            return (
              <option key={i} value={i}>
                {columnName(i)}
                {note}
              </option>
            );
          })}
        </Select>
      }
    >
      <div className="flex items-start gap-3">
        <StatusDot required={required} mapped={mapped} />
        <div className="min-w-0">
          <label htmlFor={id} className="block text-sm font-medium">
            {t(`sheet.field.${field}`)}
          </label>
          {mapped ? (
            <p className="num mt-0.5 truncate text-xs text-muted-foreground" title={samples.join(' | ')}>
              <span className="sr-only">{t('sheet.map.samples')}: </span>
              {samples.length ? samples.join(' · ') : '–'}
            </p>
          ) : (
            required && <p className="mt-0.5 text-xs text-muted-foreground">{t('sheet.map.notPicked')}</p>
          )}
        </div>
      </div>
    </Row>
  );
}

function UnusedColumns({ w }: { w: SheetWizard }) {
  const { t } = useTranslation();
  const used = new Set(Object.values(w.state.mapping));
  const unused = w.headers.map((name, i) => ({ name, i })).filter(({ i }) => !used.has(i));
  if (unused.length === 0) return null;
  return (
    <section className="space-y-2 px-1">
      <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{t('sheet.map.unused')}</h3>
      <ul className="flex flex-wrap gap-1.5">
        {unused.map(({ name, i }) => (
          <li key={i} className="rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">
            {name || t('sheet.map.emptyName')}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function MapStep({ w }: { w: SheetWizard }) {
  const { t } = useTranslation();
  const [showAll, setShowAll] = useState(false);
  const { state } = w;
  const missing = missingRequired(state.mapping);
  const done = REQUIRED_FIELDS.length - missing.length;
  // Matched optional fields always show; the toggle only reveals the unmatched ones, and hides when there are none
  // (a file from this app's own export matches all of them, so a "show all" would change nothing).
  const hidden = OPTIONAL_FIELDS.filter((f) => state.mapping[f] === undefined).length;
  const optional = showAll ? OPTIONAL_FIELDS : OPTIONAL_FIELDS.filter((f) => state.mapping[f] !== undefined);

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">{t('sheet.map.help')}</p>
      {state.template && (
        <p className="rounded-xl bg-info/10 px-4 py-2.5 text-sm text-info" data-testid="sheet-template-used">
          {t('sheet.map.template', { name: state.template.name })}
        </p>
      )}

      <Group
        title={
          <span className="flex items-center justify-between gap-3">
            <span>{t('sheet.map.requiredTitle')}</span>
            <span className="flex items-center gap-2 normal-case">
              <span className="num">
                {done}/{REQUIRED_FIELDS.length}
              </span>
              <span className="h-1.5 w-16 overflow-hidden rounded-full bg-border/70" aria-hidden>
                <span
                  className="block h-full rounded-full bg-primary transition-all"
                  style={{ width: `${(done / REQUIRED_FIELDS.length) * 100}%` }}
                />
              </span>
            </span>
          </span>
        }
      >
        {REQUIRED_FIELDS.map((f) => (
          <FieldRow key={f} w={w} field={f} required />
        ))}
      </Group>

      <Group title={t('sheet.map.optionalTitle')} footer={t('sheet.map.optionalHint')}>
        {optional.map((f) => (
          <FieldRow key={f} w={w} field={f} required={false} />
        ))}
        {hidden > 0 && (
          <li>
            <button
              type="button"
              aria-expanded={showAll}
              onClick={() => setShowAll((v) => !v)}
              className="flex min-h-11 w-full items-center justify-between px-4 text-sm text-primary transition hover:bg-muted"
            >
              {showAll ? t('sheet.map.showLess') : t('sheet.map.showAll', { count: hidden })}
              <ChevronDown className={cn('size-4 transition-transform', showAll && 'rotate-180')} aria-hidden />
            </button>
          </li>
        )}
      </Group>

      <UnusedColumns w={w} />

      {missing.length > 0 && (
        <p role="status" className="sr-only" data-testid="sheet-missing">
          {t('sheet.map.missing', { fields: missing.map((f) => t(`sheet.field.${f}`)).join(', ') })}
        </p>
      )}
    </div>
  );
}
