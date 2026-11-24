import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';

interface ImportProgressProps {
  running: boolean;
  stopping: boolean;
  finished: number;
  total: number;
  pct: number;
  onStop(): void;
  children?: ReactNode;
}

/** The progress card: counts (or a percent of the mail read, while there is no file count yet) and the stop button. */
export function ImportProgress({ running, stopping, finished, total, pct, onStop, children }: ImportProgressProps) {
  const { t } = useTranslation();
  return (
    <Card>
      <div className="mb-2 flex items-center justify-between text-sm">
        <span>{running ? t('import.busy') : t('import.progress')}</span>
        <span className="num">{total > 0 ? `${finished} / ${total}` : `${Math.round(pct)}%`}</span>
      </div>
      <Progress value={pct} label={t('import.progress')} />
      {running && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 text-xs text-muted-foreground">
            {t('import.keepOpen')} · {t('import.stopNote')}
          </p>
          <Button variant="danger" className="ml-auto min-h-11 font-semibold" onClick={onStop} disabled={stopping}>
            {stopping ? t('import.stopping') : t('import.stop')}
          </Button>
        </div>
      )}
      {children}
    </Card>
  );
}
