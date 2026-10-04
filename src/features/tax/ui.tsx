import {
  useId,
  type ChangeEvent,
  type FocusEvent,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, FlaskConical, Info, ShieldAlert } from 'lucide-react';
import Decimal from 'decimal.js';
import { cn } from '@/lib/cn';
import { formatDec } from '@/lib/format';
import type { DecStr } from '@/domain/types';

/** "-฿1,234.00", not "฿-1,234.00" (audit): the sign goes before the currency symbol. */
const money = (symbol: string, v: DecStr | null | undefined): string => {
  const text = formatDec(v, 2);
  return text.startsWith('-') ? `-${symbol}${text.slice(1)}` : `${symbol}${text}`;
};
export const thb = (v: DecStr | null | undefined): string => money('฿', v);
export const usd = (v: DecStr | null | undefined): string => money('$', v);
export const pct = (v: DecStr | null | undefined, places = 1): string =>
  v === null || v === undefined ? '–' : `${new Decimal(v).mul(100).toFixed(places)}%`;
/** Buddhist-era year in Thai, Gregorian in English (spec §3 TaxYear). */
export const yearLabel = (y: number, locale: 'th' | 'en'): string => (locale === 'th' ? `${y + 543}` : `${y}`);

const FIELD = 'mt-0.5 h-11 w-full rounded-lg border bg-background px-3 text-sm';

/** "1." → "1", ".5" → "0.5", "." → "": what the typing filter allows mid-entry, tidied when the field is left. */
export const tidyNumber = (v: string): string => (v === '.' ? '' : v.replace(/\.$/, '').replace(/^\./, '0.'));

export function Field({
  label,
  hint,
  error,
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string | null }) {
  const id = useId();
  const decimal = props.inputMode === 'decimal';
  const onBlur = (e: FocusEvent<HTMLInputElement>) => {
    props.onBlur?.(e);
    const tidy = tidyNumber(e.target.value);
    // The forms only read target.value, so a minimal event is enough.
    if (decimal && tidy !== e.target.value)
      props.onChange?.({ target: { value: tidy } } as ChangeEvent<HTMLInputElement>);
  };
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;
  return (
    <label className={cn('block text-sm', className)}>
      <span className="text-muted-foreground">{label}</span>
      <input
        {...props}
        className={cn(FIELD, decimal && 'num', error && 'border-danger ring-1 ring-danger')}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        onBlur={onBlur}
      />
      {hint && (
        <span id={`${id}-hint`} className="mt-0.5 block text-xs text-muted-foreground">
          {hint}
        </span>
      )}
      {error && (
        <span id={`${id}-error`} className="mt-0.5 block text-xs font-medium text-danger">
          {error}
        </span>
      )}
    </label>
  );
}

export function Select({
  label,
  className,
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { label: string }) {
  return (
    <label className={cn('block text-sm', className)}>
      <span className="text-muted-foreground">{label}</span>
      <select className={FIELD} {...props}>
        {children}
      </select>
    </label>
  );
}

export function Stat({ label, value, sub, testId }: { label: string; value: string; sub?: string; testId?: string }) {
  return (
    <div className="min-w-0 rounded-xl border bg-background p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="num text-lg font-semibold break-words" data-testid={testId}>
        {value}
      </div>
      {sub && <div className="text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

export function Note({
  tone = 'info',
  children,
  testId,
}: {
  tone?: 'info' | 'warn' | 'danger';
  children: ReactNode;
  testId?: string;
}) {
  const Icon = tone === 'info' ? Info : AlertTriangle;
  return (
    <p
      className={cn(
        'flex items-start gap-2 rounded-lg p-3 text-sm',
        tone === 'info' && 'bg-info/10',
        tone === 'warn' && 'bg-warn/20',
        tone === 'danger' && 'bg-danger/10',
      )}
      data-testid={testId}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

/** Spec §7.9: shown on every Tax tab, always. */
export function TaxDisclaimer() {
  const { t } = useTranslation();
  return (
    <p
      className="flex items-start gap-2 rounded-card border border-warn/60 bg-warn/10 p-3 text-sm"
      role="note"
      data-testid="tax-disclaimer"
    >
      <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{t('tax.disclaimer')}</span>
    </p>
  );
}

/** Spec §7.1: an orange banner for as long as the draft-rule simulation is on. */
export function DraftBanner({ onOff }: { onOff(): void }) {
  const { t } = useTranslation();
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-2 rounded-card bg-orange-700 p-3 text-sm font-medium text-white"
      role="alert"
      data-testid="draft-banner"
    >
      <span className="flex items-center gap-2">
        <FlaskConical className="size-4" aria-hidden /> {t('tax.draft.banner')}
      </span>
      <button type="button" className="min-h-11 rounded-lg px-3 underline" onClick={onOff}>
        {t('tax.draft.off')}
      </button>
    </div>
  );
}

export function SimpleTable({
  head,
  rows,
  testId,
  className,
}: {
  head: string[];
  rows: ReactNode[][];
  testId?: string;
  className?: string;
}) {
  return (
    <div className={cn('overflow-x-auto rounded-lg border', className)} data-testid={testId}>
      <table className="w-full text-sm">
        <thead className="bg-muted text-xs text-muted-foreground">
          <tr>
            {head.map((h, i) => (
              <th
                key={h}
                scope="col"
                className={cn('px-3 py-2 font-medium whitespace-nowrap', i === 0 ? 'text-left' : 'text-right')}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j} className={cn('px-3 py-1.5', j === 0 ? 'text-left' : 'num text-right whitespace-nowrap')}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** "Saved" / "invalid" next to a save button, announced to screen readers. */
export function SaveState({ state }: { state: 'idle' | 'saved' | 'error' }) {
  const { t } = useTranslation();
  // Always mounted, only the text changes: screen readers announce a live region that already exists (audit).
  return (
    <span
      role="status"
      aria-live="polite"
      className={cn('text-sm', state === 'error' ? 'text-danger' : 'text-positive')}
    >
      {state === 'saved' ? t('tax.form.saved') : state === 'error' ? t('tax.form.invalidMarked') : ''}
    </span>
  );
}
