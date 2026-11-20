import { memo, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ArrowRight, Check, FileUp, Loader2, Pause, Play, RotateCcw, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { TOUR_SECTIONS, TOUR_STEPS, type TourPreview, type TourStep } from './steps';
import { useTour } from './tourStore';
import type { TargetState } from './useTarget';
import { SalesWorkbookPreview, TxWorkbookPreview } from './previews/SheetPreview';
import { PdfPreview } from './previews/PdfPreview';
import { ImportStory } from './previews/ImportStory';
import { PrefsPicker } from './PrefsPicker';
import { useMediaQuery } from '@/lib/useMediaQuery';
import { NARROW_QUERY } from './useTarget';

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
  /** Slid below the screen (the page intro, after a page change). */
  hidden?: boolean;
  /** The page intro runs (the header tab is tapped): auto-advance waits. */
  paused?: boolean;
}

/** As top + translate (not top/bottom classes) so the card glides between places instead of jumping. */
const PLACE = {
  top: { top: '1rem', translate: '-50% 0' },
  bottom: { top: 'calc(100% - 1rem)', translate: '-50% -100%' },
  center: { top: '50%', translate: '-50% -50%' },
} as const;

/** A mouse that moved less than this since the stop changed has not moved (it is where Next was clicked). */
const STILL_PX = 4;

/** Stops worded differently once the user's own data is in (no 'sample numbers', no 'import your files'). */
const OWN_WORDING = new Set(['welcome', 'import']);
/** Phones (user feedback): a shorter text, so the story picture shows whole and the last stop needs no scrolling. */
const SHORT_ON_PHONE = new Set(['welcome', 'import']);

function bodyKey(id: string, own: boolean, narrow: boolean): string {
  const key = own && OWN_WORDING.has(id) ? 'bodyOwn' : 'body';
  return narrow && SHORT_ON_PHONE.has(id) ? `${key}Short` : key;
}

function TourCardView({ step, index, target, place, own, ref, hidden, paused }: TourCardProps) {
  const { t } = useTranslation();
  const { next, prev, stop, goTo, auto, toggleAuto } = useTour();
  // Held while the mouse is on the card, so reading is never cut short. Per stop, and only once the mouse moves (user
  // feedback): a mouse left where Next was clicked is not someone reading the new stop, and must not hold the tour.
  const [hoverAt, setHoverAt] = useState<number | null>(null);
  const hover = hoverAt === index;
  const lastPointer = useRef<{ index: number; x: number; y: number } | null>(null);
  const onPointer = (e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    const p = lastPointer.current;
    // Browsers send a move when the card slides under a still mouse: same spot, so not a move.
    if (p && p.index !== index && Math.hypot(e.clientX - p.x, e.clientY - p.y) < STILL_PX) return;
    lastPointer.current = { index, x: e.clientX, y: e.clientY };
    setHoverAt(index);
  };
  const nextRef = useRef<HTMLButtonElement>(null);
  const narrow = useMediaQuery(NARROW_QUERY);
  const last = index === TOUR_STEPS.length - 1;
  const wide = !!step.preview;
  const showPreview = step.preview && (!step.tap || target.tapped);
  // Auto-advance counts from when the stop is fully shown (page open, target found, hand tapped) and holds while the
  // pointer is on the card, so reading is never cut short. The first stop (language and theme, user feedback) and the
  // last one wait for the user: the tour plays by itself only once they have pressed Next.
  const plays = !last && step.id !== 'prefs';
  const timed = auto && plays;
  // A tap with nothing to read after it (a tab, user feedback): the hand's tap counts inside the stop's time, so autoMs
  // is what the user sees. Keep it above the hand's 1.5 s, or the tour moves on before the tap.
  const waitsForTap = !!step.tap && (!!step.preview || !!step.action);
  const running =
    timed && !hidden && !paused && !hover && (!step.target || target.seek !== 'seeking') && (!waitsForTap || target.tapped);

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
      : t(`tour.steps.${step.id}.${bodyKey(step.id, own, narrow)}`);
  const title = t(`tour.steps.${step.id}.${own && step.id === 'import' ? 'titleOwn' : 'title'}`);

  return (
    <section
      ref={ref}
      role="dialog"
      aria-modal="false"
      aria-labelledby="tour-title"
      className={cn(
        'tour-card pointer-events-auto fixed left-1/2 max-h-[calc(100dvh-2rem)] max-sm:p-3 overflow-y-auto rounded-card border bg-card p-4 text-card-foreground shadow-2xl',
        // Docked under what it points at; a stop with nothing to point at may use the whole screen.
        step.target && 'max-h-[55dvh]',
        'w-[calc(100vw-2rem)]',
        wide ? 'max-w-2xl' : 'max-w-md',
      )}
      style={hidden ? { top: '100%', translate: '-50% 1rem' } : PLACE[place]}
      inert={hidden}
      aria-hidden={hidden || undefined}
      onPointerMove={onPointer}
      onPointerDown={onPointer}
      onPointerLeave={() => setHoverAt(null)}
      data-testid="tour-card"
      data-step={step.id}
    >
      <div className="flex items-center gap-1">
        {/* Phones (user feedback): the chips wrapped onto two lines and took room; Next and Back are enough there. */}
        <ol className="flex flex-1 flex-wrap gap-1 max-sm:hidden" aria-label={t('tour.sections.label')}>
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
        {/* Above the title: on phones the title is pulled up into this row, and its box swallowed the tap on X. */}
        <Button variant="ghost" size="sm" className="relative z-10 ml-auto px-2" onClick={stop} aria-label={t('tour.close')} data-testid="tour-close">
          <X className="size-4" aria-hidden />
        </Button>
      </div>

      {/* Keyed by stop: only the content fades in, the card stays (no blink between stops). */}
      <div key={index} className="tour-content">
        <h2 id="tour-title" className="mt-3 text-lg font-semibold max-sm:-mt-8 max-sm:pr-10">
          {title}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground" data-testid="tour-body">
          {body}
        </p>

        {step.id === 'prefs' && <PrefsPicker />}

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

      {/* Stays at the card's bottom edge while a tall preview scrolls (phones): Next is always in reach. The last stop's
          call to action gets a row of its own, full width (user feedback: three buttons wrapped untidily). */}
      <div className="sticky -bottom-4 -mx-4 -mb-4 mt-1 flex flex-wrap items-center gap-2 bg-card px-4 pt-3 pb-4 max-sm:-bottom-3 max-sm:-mx-3 max-sm:-mb-3 max-sm:px-3 max-sm:pb-3">
        {timed && (
          // The bar is the timer: when its fill animation ends, the tour moves on. Keyed by stop, so it restarts.
          <span
            key={index}
            className="tour-timer"
            style={{ animationDuration: `${step.autoMs}ms`, animationPlayState: running ? 'running' : 'paused' }}
            onAnimationEnd={(e) => e.target === e.currentTarget && next()}
            aria-hidden
            data-testid="tour-timer"
          />
        )}
        <span className="num text-xs text-muted-foreground" data-unmasked>
          {index + 1} / {TOUR_STEPS.length}
        </span>
        {plays && (
          <Button
            variant="ghost"
            size="sm"
            className="px-2"
            onClick={toggleAuto}
            aria-pressed={auto}
            aria-label={t(auto ? 'tour.autoPause' : 'tour.autoPlay')}
            title={t(auto ? 'tour.autoPause' : 'tour.autoPlay')}
            data-testid="tour-auto"
          >
            {auto ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
          </Button>
        )}
        <span className="ml-auto flex gap-1">
          {index > 0 && (
            <Button variant="ghost" size="sm" onClick={prev} data-testid="tour-prev">
              <ArrowLeft className="size-4" aria-hidden /> {t('tour.prev')}
            </Button>
          )}
          {last ? (
            <Button variant="ghost" size="sm" onClick={() => goTo(0)} data-testid="tour-again">
              <RotateCcw className="size-4" aria-hidden /> {t('tour.again')}
            </Button>
          ) : (
            <Button ref={nextRef} size="sm" onClick={next} aria-keyshortcuts="Enter Space" data-testid="tour-next">
              {t('tour.next')}
              <ArrowRight className="size-4" aria-hidden />
            </Button>
          )}
        </span>
        {last && (
          <Button ref={nextRef} className="w-full" onClick={next} aria-keyshortcuts="Enter Space" data-testid="tour-finish">
            <FileUp className="size-4" aria-hidden /> {t('tour.finish')}
          </Button>
        )}
      </div>
    </section>
  );
}

/** The card uses the target's state, not its box: following a scrolling page must not re-render it every frame. */
const sameTarget = (a: TargetState, b: TargetState) =>
  a.seek === b.seek && a.tapped === b.tapped && a.sale === b.sale;

export const TourCard = memo(
  TourCardView,
  (a, b) =>
    a.step === b.step &&
    a.index === b.index &&
    a.place === b.place &&
    a.own === b.own &&
    a.ref === b.ref &&
    a.hidden === b.hidden &&
    a.paused === b.paused &&
    sameTarget(a.target, b.target),
);
