import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ArrowRight, Check, ChevronDown, FileUp, Loader2, RotateCcw, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { TOUR_SECTIONS, TOUR_STEPS, type TourPreview, type TourStep } from './steps';
import { useTour } from './tourStore';
import type { TargetState } from './useTarget';
import { SalesWorkbookPreview, TxWorkbookPreview } from './previews/SheetPreview';
import { PdfPreview } from './previews/PdfPreview';
import { ImportStory } from './previews/ImportStory';

const PREVIEWS: Record<TourPreview, () => React.ReactNode> = {
  xlsx: () => <TxWorkbookPreview />,
  salesXlsx: () => <SalesWorkbookPreview />,
  pdf: () => <PdfPreview />,
  story: () => <ImportStory />,
};

interface TourCardProps {
  step: TourStep;
  index: number;
  target: TargetState;
  place: 'top' | 'bottom' | 'center';
  /** The user has imported their own documents: the first and last stops speak to that. */
  own: boolean;
  ref?: React.Ref<HTMLElement>;
  /** Slid below the screen (phones: the page intro, or tucked away by hand). */
  hidden?: boolean;
  /** Phones: tuck the card away to see the whole page. */
  onTuck?: () => void;
}

/** As top + translate (not top/bottom classes) so the card glides between places instead of jumping. */
const PLACE = {
  top: { top: '1rem', translate: '-50% 0' },
  bottom: { top: 'calc(100% - 1rem)', translate: '-50% -100%' },
  center: { top: '50%', translate: '-50% -50%' },
} as const;

/** Stops worded differently once the user's own data is in (no 'sample numbers', no 'import your files'). */
const OWN_WORDING = new Set(['welcome', 'import']);

export function TourCard({ step, index, target, place, own, ref, hidden, onTuck }: TourCardProps) {
  const { t } = useTranslation();
  const { next, prev, stop, goTo } = useTour();
  const nextRef = useRef<HTMLButtonElement>(null);
  const last = index === TOUR_STEPS.length - 1;
  const wide = !!step.preview;
  const showPreview = step.preview && (!step.tap || target.tapped);

  // Keyboard users land on "Next" at every stop.
  useEffect(() => nextRef.current?.focus({ preventScroll: true }), [index]);

  const body =
    step.action === 'openSale'
      ? target.sale
        ? t('tour.steps.saleLots.body', {
            symbol: target.sale.symbol,
            sellDate: target.sale.sellDate,
            buys: target.sale.buyDates.join(', ') || '–',
            count: target.sale.buyDates.length,
          })
        : t('tour.steps.saleLots.fallback')
      : t(`tour.steps.${step.id}.${own && OWN_WORDING.has(step.id) ? 'bodyOwn' : 'body'}`);
  const title = t(`tour.steps.${step.id}.${own && step.id === 'import' ? 'titleOwn' : 'title'}`);

  return (
    <section
      ref={ref}
      role="dialog"
      aria-modal="false"
      aria-labelledby="tour-title"
      className={cn(
        'tour-card pointer-events-auto fixed left-1/2 max-h-[calc(100dvh-2rem)] max-sm:max-h-[55dvh] max-sm:p-3 overflow-y-auto rounded-card border bg-card p-4 text-card-foreground shadow-2xl',
        'w-[calc(100vw-2rem)]',
        wide ? 'max-w-2xl' : 'max-w-md',
      )}
      style={hidden ? { top: '100%', translate: '-50% 1rem' } : PLACE[place]}
      inert={hidden}
      aria-hidden={hidden || undefined}
      data-testid="tour-card"
      data-step={step.id}
    >
      <div className="flex items-center gap-1">
        <ol className="flex flex-1 flex-wrap gap-1" aria-label={t('tour.sections.label')}>
          {TOUR_SECTIONS.map((s) => (
            <li key={s}>
              <button
                type="button"
                onClick={() => goTo(TOUR_STEPS.findIndex((x) => x.section === s))}
                className={cn(
                  'rounded-full px-2 py-0.5 text-xs transition max-sm:px-1.5',
                  s === step.section
                    ? 'bg-primary font-medium text-primary-foreground'
                    : 'bg-muted text-muted-foreground hover:bg-primary/15',
                )}
                aria-current={s === step.section ? 'step' : undefined}
                data-testid={`tour-section-${s}`}
              >
                {t(`tour.sections.${s}`)}
              </button>
            </li>
          ))}
        </ol>
        {onTuck && (
          <Button variant="ghost" size="sm" className="px-2" onClick={onTuck} aria-label={t('tour.collapse')} data-testid="tour-collapse">
            <ChevronDown className="size-4" aria-hidden />
          </Button>
        )}
        <Button variant="ghost" size="sm" className="px-2" onClick={stop} aria-label={t('tour.close')} data-testid="tour-close">
          <X className="size-4" aria-hidden />
        </Button>
      </div>

      {/* Keyed by stop: only the content fades in, the card stays (no blink between stops). */}
      <div key={index} className="tour-content">
        <h2 id="tour-title" className="mt-3 text-lg font-semibold">
          {title}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground" data-testid="tour-body">
          {body}
        </p>

        {step.id === 'features' && (
          <ul className="mt-3 space-y-1.5 text-sm">
            {(t('tour.welcomePoints', { returnObjects: true }) as string[]).map((line, i) => (
              <li key={line} className="tour-row flex gap-2" style={{ animationDelay: `${150 + i * 90}ms` }}>
                <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                {line}
              </li>
            ))}
          </ul>
        )}

        {step.target && target.seek === 'seeking' && (
          <p className="tour-later mt-3 flex items-center gap-2 text-sm text-muted-foreground" aria-live="polite">
            <Loader2 className="size-4 animate-spin" aria-hidden /> {t('tour.loading')}
          </p>
        )}
        {target.seek === 'missing' && <p className="mt-3 rounded-lg bg-warn/20 p-2 text-sm">{t('tour.missing')}</p>}

        {showPreview && (
          <div className="mt-3 space-y-1.5">
            {step.tap && <p className="text-xs font-medium text-primary">{t('tour.youGet')}</p>}
            {PREVIEWS[step.preview!]()}
          </div>
        )}
      </div>

      {/* Stays at the card's bottom edge while a tall preview scrolls (phones): Next is always in reach. */}
      <div className="sticky bottom-0 -mx-4 -mb-4 mt-1 flex flex-wrap items-center gap-2 bg-card px-4 pt-3 pb-4 max-sm:-mx-3 max-sm:-mb-3 max-sm:px-3 max-sm:pb-3">
        <span className="num text-xs text-muted-foreground" data-unmasked>
          {index + 1} / {TOUR_STEPS.length}
        </span>
        <span className="ml-auto flex flex-wrap gap-2">
          {index > 0 && (
            <Button variant="ghost" size="sm" onClick={prev} data-testid="tour-prev">
              <ArrowLeft className="size-4" aria-hidden /> {t('tour.prev')}
            </Button>
          )}
          {last && (
            <Button variant="ghost" size="sm" onClick={() => goTo(0)} data-testid="tour-again">
              <RotateCcw className="size-4" aria-hidden /> {t('tour.again')}
            </Button>
          )}
          <Button
            ref={nextRef}
            size="sm"
            onClick={next}
            aria-keyshortcuts="Enter Space"
            data-testid={last ? 'tour-finish' : 'tour-next'}
          >
            {last ? (
              <>
                <FileUp className="size-4" aria-hidden /> {t('tour.finish')}
              </>
            ) : (
              <>
                {t('tour.next')}
                <ArrowRight className="size-4" aria-hidden />
              </>
            )}
          </Button>
        </span>
      </div>
    </section>
  );
}
