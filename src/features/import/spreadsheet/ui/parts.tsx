import type { ReactNode, SelectHTMLAttributes } from 'react';
import { ChevronsUpDown } from 'lucide-react';
import { cn } from '@/lib/cn';

/** iOS-style inset grouped list: one soft rounded panel, rows split by hairlines. */
export function Group({
  title,
  footer,
  children,
  className,
  ...rest
}: {
  title?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
  'data-testid'?: string;
}) {
  return (
    <section className={cn('space-y-1.5', className)}>
      {title && <h3 className="px-4 text-xs font-medium tracking-wide text-muted-foreground uppercase">{title}</h3>}
      <ul
        className="divide-y divide-border/70 overflow-hidden rounded-2xl bg-muted/60 ring-1 ring-border/50"
        data-testid={rest['data-testid']}
      >
        {children}
      </ul>
      {footer && <div className="px-4 text-xs text-muted-foreground">{footer}</div>}
    </section>
  );
}

/** One row of a Group: content on the left, a control (or nothing) on the right. */
export function Row({
  children,
  trailing,
  className,
  ...rest
}: {
  children: ReactNode;
  trailing?: ReactNode;
  className?: string;
  'data-testid'?: string;
}) {
  return (
    <li
      className={cn('flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4', className)}
      data-testid={rest['data-testid']}
    >
      <div className="min-w-0 flex-1">{children}</div>
      {trailing && <div className="shrink-0 sm:w-56">{trailing}</div>}
    </li>
  );
}

/** A native select drawn like a macOS pop-up button: a raised pill with an up/down chevron. */
export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className="relative">
      <select
        className={cn(
          'h-11 w-full appearance-none truncate rounded-xl bg-card pr-9 pl-3 text-sm shadow-sm ring-1 ring-border/80 transition hover:ring-border',
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronsUpDown
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
    </div>
  );
}

/** Segmented control (radio group): the chosen segment is a raised white pill on a grey track. */
export function Segmented<T extends string>({
  name,
  label,
  value,
  options,
  onChange,
  testId,
}: {
  name: string;
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (v: T) => void;
  testId?: string;
}) {
  return (
    <fieldset className="space-y-1.5" data-testid={testId}>
      <legend className="mb-1.5 px-1 text-sm font-medium">{label}</legend>
      <div
        className={cn(
          'grid gap-1 rounded-xl bg-muted p-1 ring-1 ring-border/50',
          options.length > 3 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3',
        )}
      >
        {options.map((o) => (
          <label
            key={o.value}
            className={cn(
              'flex min-h-10 cursor-pointer items-center justify-center rounded-lg px-2 py-1.5 text-center text-sm leading-snug transition',
              'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring',
              o.value === value
                ? 'bg-card font-medium text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <input
              type="radio"
              className="sr-only"
              name={name}
              value={o.value}
              checked={o.value === value}
              onChange={() => onChange(o.value)}
            />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
