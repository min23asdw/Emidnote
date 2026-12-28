import * as RadixDialog from '@radix-ui/react-dialog';
import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/cn';

interface DialogProps {
  open: boolean;
  onOpenChange?: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Shows an X in the corner; it and Esc call this. */
  onClose?: () => void;
  closeLabel?: string;
}

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  className,
  onClose,
  closeLabel,
}: DialogProps) {
  const change = onClose ? (next: boolean) => (next ? onOpenChange?.(next) : onClose()) : onOpenChange;
  return (
    <RadixDialog.Root open={open} onOpenChange={change}>
      <RadixDialog.Portal>
        {/* Two layers on purpose. The blur is static: a backdrop-filter that is also being faded would be recomputed on
            every frame of the fade (costly on a weak GPU). Only the plain dark layer, which costs almost nothing, fades. */}
        <div aria-hidden className="fixed inset-0 z-40 backdrop-blur-sm" />
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-black/50 data-[state=closed]:animate-fade-out data-[state=open]:animate-fade-in" />
        <RadixDialog.Content
          className={cn(
            'fixed top-1/2 left-1/2 z-50 w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-card border bg-card p-6 shadow-xl data-[state=closed]:animate-pop-out data-[state=open]:animate-pop-in',
            className,
          )}
        >
          {onClose && (
            <RadixDialog.Close
              aria-label={closeLabel}
              data-testid="dialog-close"
              className="absolute top-3 right-3 grid size-10 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <X className="size-5" aria-hidden />
            </RadixDialog.Close>
          )}
          <RadixDialog.Title className={cn('text-lg font-semibold', onClose && 'pr-10')}>{title}</RadixDialog.Title>
          {description ? (
            <RadixDialog.Description className="mt-1 text-sm text-muted-foreground">
              {description}
            </RadixDialog.Description>
          ) : (
            <RadixDialog.Description className="sr-only">{title}</RadixDialog.Description>
          )}
          <div className="mt-4">{children}</div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
