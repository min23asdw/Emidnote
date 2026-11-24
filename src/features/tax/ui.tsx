import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FocusEvent,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';
import { useTranslation } from 'react-i18next';
import Decimal from 'decimal.js';
import { AlertTriangle, CheckCircle2, FlaskConical, Info, Loader2, Plus, ShieldAlert } from 'lucide-react';
import type { AutoSaveState } from './useAutoSave';
import { cn } from '@/lib/cn';
import { ungroupNumber } from '@/lib/numberInput';
import { NumberInput } from '@/components/ui/number-input';
import { Button } from '@/components/ui/button';
import { CardTitle } from '@/components/ui/card';

export { DEC, fxText, NUM, otherIncomeTotal, pct, thb, thb0, usd, yearLabel } from './fmt';

const TIP_GAP = 16;
const TIP_WIDTH = 320;

/**
 * An ⓘ that shows an explanation when tapped (user feedback: "พวก detail ทำเป็น tooltip ที่กดแล้วแสดง"). Tap, not
 * hover, so it works on phones; Esc or a tap elsewhere closes it. The panel is placed under the button and kept on
 * screen, so it never adds a horizontal scroll at 360px. Safe inside a <summary>: the tap does not fold the step.
 */
export function InfoTip({ children, label, testId }: { children: ReactNode; label?: string; testId?: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [shift, setShift] = useState(0);
  const [width, setWidth] = useState(TIP_WIDTH);
  const id = useId();
  const box = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const left = button.current.getBoundingClientRect().left;
    // clientWidth, not innerWidth: on phones innerWidth can report a zoomed-out layout wider than the screen.
    const screen = document.documentElement.clientWidth;
    const w = Math.min(TIP_WIDTH, screen - 2 * TIP_GAP);
    const clamped = Math.min(Math.max(left - 8, TIP_GAP), screen - w - TIP_GAP);
    setWidth(w);
    setShift(clamped - left);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <span ref={box} className="relative inline-flex align-middle">
      <button
        ref={button}
        type="button"
        aria-label={label ?? t('tax.info')}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={(e) => {
          // inside a <summary> the tap must not fold the step
          e.preventDefault();
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className={cn(
          '-my-1 inline-flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          open && 'bg-muted text-foreground',
        )}
        data-testid={testId}
      >
        <Info className="size-4" aria-hidden />
      </button>
      {open && (
        <span
          id={id}
          role="note"
          className="absolute top-full z-30 mt-1 block space-y-2 rounded-lg border bg-card p-3 text-left text-sm font-normal whitespace-normal text-foreground shadow-lg"
          style={{ left: shift, width }}
          onClick={(e) => e.stopPropagation()}
          data-testid={testId ? `${testId}-text` : undefined}
        >
          {children}
        </span>
      )}
    </span>
  );
}

/** A heading with its explanation behind an ⓘ instead of a paragraph under it. */
export function TitleInfo({
  as: Tag = 'h3',
  title,
  info,
  className,
  testId,
}: {
  as?: 'h2' | 'h3' | 'span';
  title: ReactNode;
  info: ReactNode;
  className?: string;
  testId?: string;
}) {
  return (
    <Tag className={cn('flex items-center gap-1 font-semibold', className)}>
      <span>{title}</span>
      <InfoTip testId={testId}>{info}</InfoTip>
    </Tag>
  );
}

/**
 * M9: where principal came from. Statements cover a period, so principal can be part recorded, part estimated; the
 * page says which instead of calling the whole sum an estimate (user feedback).
 */
export function principalKind(p: {
  source: 'RECORDED' | 'ESTIMATE';
  totalUSD: string;
  estimatedUSD: string;
}): 'Estimated' | 'Recorded' | 'Mixed' {
  const estimated = new Decimal(p.estimatedUSD);
  if (p.source === 'RECORDED' || estimated.lte(0)) return 'Recorded';
  return new Decimal(p.totalUSD).minus(estimated).gt('0.005') ? 'Mixed' : 'Estimated';
}

// mt-1 / hint mt-1.5: Thai marks above and below the line need room between the label, the box and the hint.
const FIELD = 'mt-1 h-11 w-full rounded-lg border bg-background px-3 text-sm';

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
    if (!decimal) return;
    const raw = ungroupNumber(e.target.value);
    const tidy = tidyNumber(raw);
    // The forms only read target.value, so a minimal event is enough.
    if (tidy !== raw) props.onChange?.({ target: { value: tidy } } as ChangeEvent<HTMLInputElement>);
  };
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;
  const shared = {
    className: cn(FIELD, decimal && 'num', error && 'border-danger ring-1 ring-danger'),
    'aria-invalid': error ? true : undefined,
    'aria-describedby': describedBy,
    onBlur,
  };
  return (
    <label className={cn('block text-sm', className)}>
      <span className="text-muted-foreground">{label}</span>
      {decimal ? (
        // Amounts show thousands separators but hand the forms the bare number.
        <NumberInput
          {...props}
          {...shared}
          value={String(props.value ?? '')}
          onValueChange={(raw) => props.onChange?.({ target: { value: raw } } as ChangeEvent<HTMLInputElement>)}
        />
      ) : (
        <input {...props} {...shared} />
      )}
      {hint && (
        <span id={`${id}-hint`} className="mt-1.5 block text-xs leading-relaxed text-muted-foreground">
          {hint}
        </span>
      )}
      {error && (
        <span id={`${id}-error`} className="mt-1.5 block text-xs font-medium text-danger">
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

/** The foot of a form that saves on submit: the "fix the marked fields" alert, then Save and Cancel. */
export function FormFooter({
  invalid,
  saveTestId,
  onCancel,
}: {
  invalid: boolean;
  saveTestId: string;
  onCancel(): void;
}) {
  const { t } = useTranslation();
  return (
    <>
      {invalid && (
        <p role="alert" className="text-sm text-danger">
          {t('tax.form.invalidMarked')}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" data-testid={saveTestId}>
          {t('tax.form.save')}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          {t('tax.form.cancel')}
        </Button>
      </div>
    </>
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
export function TaxDisclaimer({ large = false }: { large?: boolean } = {}) {
  const { t } = useTranslation();
  return (
    // Always on screen, but quiet: a slim line rather than a warning box above everything (user feedback: too busy).
    <p
      className={`flex items-start gap-2 leading-relaxed text-muted-foreground ${large ? 'text-sm' : 'text-xs'}`}
      role="note"
      data-testid={large ? 'tax-disclaimer-report' : 'tax-disclaimer'}
    >
      <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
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

/**
 * Long lists scroll inside their own box, with a sticky table header, so the next section of the page is never far
 * below (user feedback: step 2's 88 transfers and the 26 holdings findings took several screens each).
 */
// svh, not dvh: dvh follows the phone browser's toolbar as it hides and shows while scrolling, so the box kept
// resizing under the reader's finger (user feedback: "it grows by itself when scrolling, not smooth").
const SCROLL_BOX = 'max-h-[min(60svh,34rem)] overflow-auto overscroll-contain';

/** A keyboard-focusable, named scrolling region (WCAG: a scrollable region must be reachable without a mouse). */
export function ScrollBox({
  label,
  className,
  testId,
  children,
}: {
  label: string;
  className?: string;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      className={cn(
        SCROLL_BOX,
        'rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        className,
      )}
      data-testid={testId}
    >
      {children}
    </div>
  );
}

export function SimpleTable({
  head,
  rows,
  testId,
  className,
  scroll,
}: {
  head: string[];
  rows: ReactNode[][];
  testId?: string;
  className?: string;
  /** Names the table's scrolling region; given, a long table scrolls in a box under a header that stays put. */
  scroll?: string;
}) {
  return (
    <div
      className={cn(
        'overflow-x-auto rounded-lg border',
        scroll && `${SCROLL_BOX} focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none`,
        className,
      )}
      data-testid={testId}
      {...(scroll ? { role: 'region', 'aria-label': scroll, tabIndex: 0 } : {})}
    >
      <table className="w-full text-sm">
        <thead className={cn('bg-muted text-xs text-muted-foreground', scroll && 'sticky top-0 z-10')}>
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

/**
 * The state of a form that saves by itself: "saving…", "✓ saved automatically 14:05" or what to fix. It stays on
 * screen, so the user can always tell whether what they typed is stored.
 */
export function AutoSaveStatus({ state, testId }: { state: AutoSaveState; testId?: string }) {
  const { t, i18n } = useTranslation();
  const time = state.savedAt?.toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' });
  const Icon = state.status === 'pending' ? Loader2 : state.status === 'error' ? AlertTriangle : CheckCircle2;
  const text =
    state.status === 'pending'
      ? t('tax.autosave.saving')
      : state.status === 'error'
        ? t('tax.autosave.error')
        : state.status === 'saved'
          ? t('tax.autosave.saved', { time })
          : t('tax.autosave.idle');
  return (
    <p
      role="status"
      aria-live="polite"
      data-status={state.status}
      data-testid={testId}
      className={cn(
        'flex items-center gap-1.5 text-sm',
        state.status === 'error' ? 'font-medium text-danger' : 'text-muted-foreground',
        state.status === 'saved' && 'text-positive',
      )}
    >
      <Icon className={cn('size-4 shrink-0', state.status === 'pending' && 'animate-spin')} aria-hidden />
      <span>{text}</span>
    </p>
  );
}

interface ListHeaderProps {
  title: ReactNode;
  addLabel: string;
  /** False while the add form is open, so the button does not show twice. */
  canAdd: boolean;
  onAdd(): void;
  addTestId: string;
}

/**
 * A list card's title with its "add" button. Phones: the button gets its own full-width row under the title, so a long
 * Thai title and label never squeeze each other. Wider screens: one row, button on the right. Same height (44 px touch
 * target) and the same quiet style for every list, so two cards in one step don't shout with two solid buttons.
 */
export function ListHeader({ title, addLabel, canAdd, onAdd, addTestId }: ListHeaderProps) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
      <CardTitle>{title}</CardTitle>
      {canAdd && (
        <Button
          variant="secondary"
          className="w-full shrink-0 text-primary sm:w-auto"
          onClick={onAdd}
          data-testid={addTestId}
        >
          <Plus className="size-4" aria-hidden /> {addLabel}
        </Button>
      )}
    </div>
  );
}
