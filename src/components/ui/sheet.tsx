import * as RadixDialog from '@radix-ui/react-dialog';
import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/cn';

interface SheetProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  closeLabel: string;
  className?: string;
  testId?: string;
  /** No header or padding of its own: for content that brings its own title bar and close button (the PDF viewer). */
  bare?: boolean;
}

/** Side sheet on wide screens, bottom sheet on phones (spec §8 detail sheet, §10.4 BottomSheet). */
export function Sheet({
  open,
  onOpenChange,
  title,
  description,
  children,
  closeLabel,
  className,
  testId,
  bare,
}: SheetProps) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-black/40 data-[state=closed]:animate-fade-out data-[state=open]:animate-fade-in" />
        <RadixDialog.Content
          data-testid={testId}
          className={cn(
            'fixed inset-x-0 bottom-0 z-50 flex max-h-[88dvh] flex-col rounded-t-card border bg-card shadow-xl',
            'data-[state=closed]:animate-sheet-up-out data-[state=open]:animate-sheet-up-in md:data-[state=closed]:animate-sheet-side-out md:data-[state=open]:animate-sheet-side-in',
            'md:inset-y-0 md:right-0 md:left-auto md:max-h-none md:w-[min(640px,100vw)] md:rounded-none md:rounded-l-card',
            className,
          )}
        >
          {bare ? (
            <>
              <RadixDialog.Title className="sr-only">{title}</RadixDialog.Title>
              <RadixDialog.Description className="sr-only">{description ?? title}</RadixDialog.Description>
            </>
          ) : (
            <div className="flex items-start justify-between gap-3 border-b px-4 py-3">
              <div className="min-w-0">
                <RadixDialog.Title className="text-lg font-semibold">{title}</RadixDialog.Title>
                {description ? (
                  <RadixDialog.Description className="text-sm text-muted-foreground">
                    {description}
                  </RadixDialog.Description>
                ) : (
                  <RadixDialog.Description className="sr-only">{title}</RadixDialog.Description>
                )}
              </div>
              <RadixDialog.Close
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl hover:bg-muted"
                aria-label={closeLabel}
              >
                <X className="size-5" aria-hidden />
              </RadixDialog.Close>
            </div>
          )}
          <div className={cn('min-h-0 flex-1 overflow-y-auto overscroll-contain', !bare && 'px-4 py-4')}>
            {children}
          </div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
