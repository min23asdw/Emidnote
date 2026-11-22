import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Check, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { missingRequired } from '../setup';
import { useSheetWizard, type SheetWizard, type Step } from '../useSheetWizard';
import { FileStep } from './FileStep';
import { FormatStep } from './FormatStep';
import { MapStep } from './MapStep';
import { PreviewStep } from './PreviewStep';
import { TemplateBar } from './TemplateBar';

const STEPS: Step[] = ['file', 'map', 'format', 'preview'];
const NEXT: Partial<Record<Step, Step>> = { file: 'map', map: 'format', format: 'preview' };
const PREV: Partial<Record<Step, Step>> = { map: 'file', format: 'map', preview: 'format' };
const SHELL =
  'rounded-3xl border border-border/60 bg-card p-5 shadow-[0_1px_2px_rgb(0_0_0/0.04),0_12px_32px_-16px_rgb(0_0_0/0.18)] sm:p-7';

/** Progress as a segmented track: done steps get a check and can be revisited, later ones stay grey. */
function Stepper({ w }: { w: SheetWizard }) {
  const { t } = useTranslation();
  const at = STEPS.indexOf(w.state.step);
  return (
    <ol className="grid grid-cols-4 gap-1 rounded-2xl bg-muted p-1 ring-1 ring-border/50" aria-label={t('sheet.title')}>
      {STEPS.map((s, i) => {
        const current = i === at;
        const done = i < at;
        return (
          <li key={s} aria-current={current ? 'step' : undefined}>
            <button
              type="button"
              disabled={!done}
              onClick={() => void w.actions.goto(s)}
              className={cn(
                'flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl px-1.5 text-xs transition sm:text-sm',
                current && 'bg-card font-semibold text-foreground shadow-sm',
                done && 'text-foreground hover:bg-card/60',
                !current && !done && 'text-muted-foreground',
              )}
            >
              <span
                className={cn(
                  'grid size-5 shrink-0 place-items-center rounded-full text-[10px] font-semibold',
                  current && 'bg-primary text-primary-foreground',
                  done && 'bg-primary/15 text-primary',
                  !current && !done && 'bg-border/80',
                )}
                aria-hidden
              >
                {done ? <Check className="size-3" /> : i + 1}
              </span>
              <span className="truncate">{t(`sheet.steps.${s}`)}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function Done({ w, onClose }: { w: SheetWizard; onClose: () => void }) {
  const { t } = useTranslation();
  const r = w.state.result!;
  return (
    <div className={cn(SHELL, 'animate-rise text-center')} aria-live="polite" data-testid="sheet-done">
      <span className="mx-auto grid size-16 place-items-center rounded-full bg-positive/15 text-positive">
        <Check className="size-8" strokeWidth={2.5} aria-hidden />
      </span>
      <h2 className="mt-4 text-2xl font-semibold tracking-tight">{t('sheet.done.title')}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{t('sheet.done.subtitle')}</p>
      <ul className="mx-auto mt-5 max-w-sm divide-y divide-border/70 rounded-2xl bg-muted/60 text-left text-sm ring-1 ring-border/50">
        <li className="px-4 py-2.5 font-medium" data-testid="sheet-done-imported">
          {t('sheet.done.imported', { count: r.imported })}
        </li>
        <li className="px-4 py-2.5 text-muted-foreground">{t('sheet.done.skipped', { count: r.skipped })}</li>
        <li className="px-4 py-2.5 text-muted-foreground">{t('sheet.done.invalid', { count: r.invalid })}</li>
      </ul>
      <div className="mt-6 flex flex-col items-center gap-2 sm:flex-row sm:justify-center">
        <Link
          to="/transactions"
          className="inline-flex h-11 items-center rounded-full bg-primary px-6 font-medium text-primary-foreground shadow-sm transition hover:opacity-90"
        >
          {t('sheet.done.view')}
        </Link>
        <Button variant="secondary" className="rounded-full px-6" onClick={w.actions.reset}>
          {t('sheet.done.again')}
        </Button>
        <Button variant="ghost" className="rounded-full text-primary" onClick={onClose}>
          {t('sheet.back')}
        </Button>
      </div>
    </div>
  );
}

/** The spreadsheet import wizard: file, columns, formats, preview, then a result. `onClose` returns to the PDF import. */
export function SheetImport({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const w = useSheetWizard();
  const { state, actions } = w;
  const step = state.step;

  if (step === 'done' && state.result) return <Done w={w} onClose={onClose} />;

  const canNext =
    step === 'file' ? !!state.file : step === 'map' ? missingRequired(state.mapping).length === 0 : step === 'format';

  return (
    <div className={cn(SHELL, 'space-y-6')} data-testid="sheet-import">
      <header>
        <h2 className="text-2xl font-semibold tracking-tight">{t('sheet.title')}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t('sheet.intro')}</p>
      </header>
      <Stepper w={w} />

      <div key={step} className="animate-rise space-y-6">
        {step === 'file' && <FileStep w={w} />}
        {step === 'map' && <MapStep w={w} />}
        {step === 'format' && <FormatStep w={w} />}
        {step === 'preview' && <PreviewStep w={w} />}
        {(step === 'map' || step === 'format') && <TemplateBar w={w} />}
      </div>

      {state.error === 'failed' && (
        <p role="alert" className="rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger">
          {t('sheet.errors.failed')}
        </p>
      )}

      <footer className="flex items-center justify-between gap-2 border-t border-border/70 pt-5">
        <Button
          variant="ghost"
          className="rounded-full pl-2 text-primary"
          onClick={() => (PREV[step] ? void actions.goto(PREV[step]) : onClose())}
        >
          {PREV[step] && <ChevronLeft className="size-4" aria-hidden />}
          {PREV[step] ? t('sheet.back') : t('sheet.cancel')}
        </Button>
        {NEXT[step] && (
          <Button
            className="rounded-full pr-4 pl-6"
            disabled={!canNext}
            onClick={() => void actions.goto(NEXT[step]!)}
            data-testid="sheet-next"
          >
            {t('sheet.next')}
            <ChevronRight className="size-4" aria-hidden />
          </Button>
        )}
        {step === 'preview' && (
          <Button
            className="rounded-full px-6"
            disabled={w.counts.fresh === 0 || state.importing}
            onClick={() => void actions.runImport()}
            data-testid="sheet-import-btn"
          >
            {state.importing ? t('sheet.preview.importing') : t('sheet.preview.importBtn', { count: w.counts.fresh })}
          </Button>
        )}
      </footer>
    </div>
  );
}
